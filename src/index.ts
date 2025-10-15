import { config } from "dotenv";
import { parseInboundEvent } from "./schemas/artifacts";
import { mastra } from "./mastra";

config();

const ensureOpenAIKey = () => {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY is not set. Populate .env (see .env.example) before running the workflow.",
    );
  }
};

const parseEventArgument = (): unknown => {
  const [, , ...rest] = process.argv;
  const flagIndex = rest.findIndex((arg) => arg === "--event" || arg === "-e");
  const payload = flagIndex >= 0 ? rest[flagIndex + 1] : undefined;
  if (!payload) {
    throw new Error(
      `Missing --event argument. Provide a JSON payload, e.g. --event '{"type":"user_question","body":"What is the current release status?"}'`,
    );
  }

  try {
    return JSON.parse(payload);
  } catch (error) {
    throw new Error(
      `Invalid JSON for --event payload: ${(error as Error).message}`,
    );
  }
};

const main = async () => {
  ensureOpenAIKey();
  const eventInput = parseEventArgument();
  const event = parseInboundEvent(eventInput);

  const workflow = mastra.getWorkflow("iterativeReplyWorkflow");
  const run = await workflow.createRunAsync();

  const outcome = await run.start({
    inputData: { event },
  });

  if (outcome.status !== "success") {
    if ((outcome as any).error) {
      throw (outcome as any).error;
    }
    throw new Error(`Workflow did not succeed (status=${outcome.status}).`);
  }

  const { replyDecision, iterations, acceptedThought, writer, meta, timings } =
    outcome.result;
  const output = {
    replyDecision,
    acceptedThought,
    response: writer?.response,
    attempts: {
      used: meta.attemptsUsed,
      max: meta.maxAttempts,
      accepted: meta.accepted,
    },
    iterations,
    timings,
  };

  console.log(JSON.stringify(output, null, 2));
};

main().catch((error) => {
  console.error("[iterative-reply-workflow] Unhandled error:", error);
  process.exit(1);
});
