import { Agent } from "@mastra/core/agent";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { Thought } from "./thought-agent";
import { InboundEvent } from "../../schemas/artifacts";

/**
 * WriterResponseSchema
 *
 * Final user-facing reply message derived from an accepted internal thought.
 * Constraints align with feature spec (concise, <= 300 chars).
 */
export const WriterResponseSchema = z.object({
  response: z
    .string()
    .trim()
    .min(1)
    .max(300, "Response must be <= 300 characters."),
});
export type WriterResponse = z.infer<typeof WriterResponseSchema>;

export const parseWriterResponse = (input: unknown): WriterResponse =>
  WriterResponseSchema.parse(input);

/* -------------------------------------------------------------------------- */
/*  Instructions                                                              */
/* -------------------------------------------------------------------------- */

const WRITER_AGENT_INSTRUCTIONS = `
You transform an ACCEPTED internal thought into a FINAL user-facing reply.

Rules:
1. Maximum length: 300 characters (hard limit).
2. Be direct, clear, and helpful—no meta commentary about reasoning.
3. Do NOT expose internal process (no references to "thought", "agent", "reasoning").
4. If essential info is missing to fulfill the request, ask for ONLY the minimal specific details (max 2 clarifying asks).
5. Avoid hallucinating specifics not present in the event/thought.
6. No unnecessary apologies; only apologize if correcting a clear error.
7. No sign-offs unless explicitly appropriate (rare).
8. Maintain a neutral, professional tone. Brief, not curt.
9. DO NOT include JSON in the message body; the JSON wrapper is your entire output format.

Output ONLY valid JSON:
{
  "response": "<final user-facing message>"
}
`.trim();

/* -------------------------------------------------------------------------- */
/*  Prompt Builder                                                            */
/* -------------------------------------------------------------------------- */

export interface BuildWriterPromptOptions {
  /**
   * Optional style hint (e.g., "neutral", "empathetic", "succinct").
   * Defaults to neutral if omitted.
   */
  styleHint?: string;
  /**
   * 1-based attempt index (for potential iterative rewriting flows).
   */
  attempt?: number;
}

export function buildWriterPrompt(
  event: InboundEvent,
  acceptedThought: Thought,
  options: BuildWriterPromptOptions = {},
): string {
  const { styleHint = "neutral", attempt = 1 } = options;

  const metadataPretty =
    event.metadata && Object.keys(event.metadata).length > 0
      ? JSON.stringify(event.metadata, null, 2)
      : "null";

  return [
    WRITER_AGENT_INSTRUCTIONS,
    "",
    "Context:",
    `attempt: ${attempt}`,
    `styleHint: ${styleHint}`,
    `event.type: ${event.type}`,
    `event.body: ${event.body || "<EMPTY>"}`,
    `event.metadata: ${metadataPretty}`,
    "acceptedThought:",
    JSON.stringify(acceptedThought),
    "",
    'Return ONLY the JSON object {"response": "..."}.',
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/*  Agent Definition                                                          */
/* -------------------------------------------------------------------------- */

export const writerAgent = new Agent({
  name: "writer-agent",
  description:
    "Converts an accepted internal thought into a concise user-facing reply (<=300 chars).",
  instructions: WRITER_AGENT_INSTRUCTIONS,
  model: openai("gpt-4o-mini"),
  defaultGenerateOptions: {
    output: WriterResponseSchema,
  },
});

/* -------------------------------------------------------------------------- */
/*  High-Level Helper                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Write a final response given an inbound event and accepted thought.
 * Applies fast-path handling for empty bodies to avoid unnecessary model calls.
 */
export async function writeResponse(
  event: InboundEvent,
  acceptedThought: Thought,
  options: BuildWriterPromptOptions = {},
): Promise<WriterResponse> {
  const { styleHint = "neutral", attempt = 1 } = options;

  // Fast path: if accepted thought missing, return clarification request.
  if (!acceptedThought.thought || acceptedThought.thought.trim().length === 0) {
    return {
      response:
        "Need an accepted internal thought to synthesize a reply—regenerate reasoning first.",
    };
  }

  // Build canonical prompt via helper to keep format consistent
  const prompt = buildWriterPrompt(event, acceptedThought, {
    styleHint,
    attempt,
  });

  const result = await writerAgent.generate(prompt, {
    output: WriterResponseSchema,
  });
  return WriterResponseSchema.parse(await result.object);
}
