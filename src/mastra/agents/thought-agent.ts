import { Agent } from "@mastra/core/agent";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { InboundEvent } from "../../schemas/artifacts";
import {
  ReplyDecisionSchema,
  type ReplyDecision,
} from "./reply-decision-agent";

/**
 * ThoughtSchema
 *
 * Represents a single candidate "thought" (internal reasoning / plan snippet)
 * that could underpin a final user-facing reply. This is NOT sent to the user;
 * it is evaluated by a separate evaluation agent before a writer agent crafts
 * the actual response.
 *
 * Constraints:
 *  - Keep concise for latency + token efficiency.
 *  - Avoid leaking internal rubric text (pure reasoning about event + intent).
 */
export const ThoughtSchema = z.object({
  thought: z
    .string()
    .trim()
    .min(1)
    .max(400, "Thought must be <= 400 chars to conserve tokens"),
});
export type Thought = z.infer<typeof ThoughtSchema>;

export const parseThought = (input: unknown): Thought =>
  ThoughtSchema.parse(input);

const THOUGHT_AGENT_INSTRUCTIONS = `
You generate a concise internal THOUGHT (not the final user reply).

Purpose:
- Provide a focused proposed answer or action stance the system *might* reply with.
- This text will be evaluated for suitability before being turned into a user-facing message.

Rules:
1. Do NOT include prefatory phrases like "Thought:" or "Internal thought".
2. Do NOT ask questions unless clarifying lack of information is essential.
3. Keep under 400 characters—brevity with substance.
4. Refer only to information present in the event body & provided reason.
5. If context is insufficient, propose a minimal clarifying intent (e.g. "Need X to proceed").
6. Avoid hallucinating specifics not present in the event.
7. This is NOT the final response—avoid sign-offs or pleasantries.

Output ONLY JSON:
{
  "thought": "<concise reasoning or candidate content>"
}
`.trim();

/**
 * Options for building a thought prompt across iterative refinement rounds.
 */
export interface BuildThoughtPromptOptions {
  /**
   * 1-based attempt index. Used to guide diversification on retries.
   */
  attempt: number;
  /**
   * Prior rejected thoughts (raw text). Used to discourage repetition.
   */
  rejected?: string[];
}

/**
 * Build a deterministic prompt string to generate a candidate thought.
 *
 * Centralizing this logic ensures consistent formatting across workflow
 * iterations and enables future test harnesses to snapshot prompt evolution.
 */
export function buildThoughtPrompt(
  event: InboundEvent,
  decision: ReplyDecision,
  options: BuildThoughtPromptOptions,
): string {
  const { attempt, rejected = [] } = options;

  const baseSections: string[] = [
    THOUGHT_AGENT_INSTRUCTIONS,
    "",
    "Event Context:",
    `type: ${event.type}`,
    `body: ${event.body || "<EMPTY>"}`,
    `metadata: ${
      event.metadata && Object.keys(event.metadata).length > 0
        ? JSON.stringify(event.metadata, null, 2)
        : "null"
    }`,
    "",
    "Reply Decision:",
    JSON.stringify(ReplyDecisionSchema.parse(decision)),
    "",
    `Attempt: ${attempt}`,
  ];

  if (rejected.length > 0) {
    baseSections.push(
      "",
      "Previously Rejected Thoughts (avoid repeating, address shortcomings):",
      ...rejected.map((t, idx) => `#${idx + 1}: ${t}`),
      "",
      "Guidance: Produce a materially improved or alternative angle. Eliminate weaknesses or vagueness present above.",
    );
  }

  baseSections.push(
    "",
    'Return ONLY the JSON object {"thought": "..."} with no extra commentary.',
  );

  return baseSections.join("\n");
}

/**
 * thoughtAgent
 *
 * Generates a single candidate internal reasoning snippet (ThoughtSchema).
 * The workflow may call this multiple times, feeding rejections back in.
 */
export const thoughtAgent = new Agent({
  name: "thought-agent",
  description:
    "Generates concise internal candidate thoughts to underpin a final user-facing reply.",
  instructions: THOUGHT_AGENT_INSTRUCTIONS,
  model: openai("gpt-4o-mini"),
  defaultGenerateOptions: {
    output: ThoughtSchema,
  },
});

/**
 * High-level helper to obtain a parsed Thought object.
 * (Optional utility for non-workflow consumers.)
 */
export async function generateThought(
  event: InboundEvent,
  decision: ReplyDecision,
  options: BuildThoughtPromptOptions,
): Promise<Thought> {
  // Cheap guard: empty body fallback (avoid model call).
  if (!event.body || event.body.trim().length === 0) {
    return {
      thought:
        "Insufficient content to form a response—request clarification or additional details.",
    };
  }

  const prompt = buildThoughtPrompt(event, decision, options);
  const result = await thoughtAgent.generate(prompt, {
    output: ThoughtSchema,
  });
  return ThoughtSchema.parse(await result.object);
}
