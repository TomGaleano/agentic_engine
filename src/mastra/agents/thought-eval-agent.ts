import { Agent } from "@mastra/core/agent";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { InboundEvent, InboundEventSchema } from "../../schemas/artifacts";
import { ReplyDecision, ReplyDecisionSchema } from "./reply-decision-agent";
import { Thought, ThoughtSchema } from "./thought-agent";

/**
 * ThoughtEvaluationSchema
 *
 * Represents the evaluation outcome for a single candidate internal thought.
 *
 * Fields:
 *  - accepted: boolean        Whether the thought is good enough to proceed to final writing.
 *  - reason: string           Concise justification referencing specific acceptance / rejection criteria.
 *  - improvements?: string    Optional guidance for refining the next thought attempt (present when rejected).
 *
 * Design Notes:
 *  - Keep reason short for token efficiency and easier automated telemetry analysis.
 *  - improvements is omitted when accepted to minimize noise.
 *  - Distinguish clearly between structural deficiencies (too long, vague, hallucinated) vs. content gaps.
 */
export const ThoughtEvaluationSchema = z.object({
  accepted: z.boolean(),
  reason: z.string().trim().min(1).max(200),
  improvements: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .optional()
    .describe(
      "Actionable guidance for improvement when rejected; omitted if accepted.",
    ),
});
export type ThoughtEvaluation = z.infer<typeof ThoughtEvaluationSchema>;

export const parseThoughtEvaluation = (input: unknown): ThoughtEvaluation =>
  ThoughtEvaluationSchema.parse(input);

/**
 * Evaluation Rubric (encoded via instructions + prompt):
 *
 * ACCEPT a thought when ALL of the following are true:
 *  - Grounded strictly in provided event body, metadata, and reply decision reason.
 *  - Concise (<= 400 chars already enforced upstream) and semantically dense.
 *  - Does not hallucinate specifics absent from the event (dates, names, metrics, commitments).
 *  - Either (a) directly frames an answer direction OR (b) requests minimal missing info if essential.
 *  - Avoids user-facing pleasantries, signatures, or "final answer" styling (it's an internal reasoning artifact).
 *
 * REJECT a thought when ANY of the following hold:
 *  - Vague (e.g., "Provide status" without clarifying which status).
 *  - Merely restates the event body without value.
 *  - Contains hallucinated or speculative details.
 *  - Overly verbose, conversational, or includes sign-offs.
 *  - Asks unnecessary broad clarifications instead of proposing an action.
 *  - Contradicts reply decision reason / misinterprets intent.
 *  - Indicates it is the "final reply" or addresses the user directly.
 */
const THOUGHT_EVAL_AGENT_INSTRUCTIONS = `
You evaluate an INTERNAL candidate thought (reasoning snippet) before it becomes a user-facing reply.

Decide:
- accepted=true  : The thought is sufficiently precise, grounded, and actionable to proceed to drafting.
- accepted=false : The thought needs refinement.

Acceptance Checklist (ALL must be satisfied):
1. Grounded: No invented facts or details not present in event / metadata / decision.
2. Relevant: Directly addresses the event's intent or required clarification.
3. Utility: Moves toward answering or obtaining only essential missing info.
4. Non-final: Not phrased like a final response; no fluff, no sign-off.
5. Concise & Specific: Adds value beyond restating the event.

If rejecting:
- Provide concise reason.
- Provide improvements: actionable rewrite guidance (NOT a replacement thought; NO JSON; imperative phrasing OK).

If accepting:
- Provide reason only (no improvements field).

Output ONLY JSON:
{
  "accepted": true|false,
  "reason": "<short justification>",
  "improvements": "<actionable guidance if rejected>"
}

Never include stray keys, markdown, or commentary.
`.trim();

export interface BuildThoughtEvaluationPromptOptions {
  /**
   * Current attempt number (1-based) to contextualize iterative refinement.
   */
  attempt: number;
  /**
   * Previously rejected reasons (justifications) to discourage repeated failure modes.
   */
  priorRejectionReasons?: string[];
}

/**
 * Build a deterministic evaluation prompt for a thought.
 *
 * Centralizing this builder ensures:
 *  - Stable formatting for regression testing.
 *  - Consistent iterative guidance (attempt indexing, prior rejections).
 */
export function buildThoughtEvaluationPrompt(
  event: InboundEvent,
  replyDecision: ReplyDecision,
  thought: Thought,
  options: BuildThoughtEvaluationPromptOptions,
): string {
  const { attempt, priorRejectionReasons = [] } = options;
  const metadata =
    event.metadata && Object.keys(event.metadata).length > 0
      ? JSON.stringify(event.metadata, null, 2)
      : "null";

  const sections: string[] = [
    THOUGHT_EVAL_AGENT_INSTRUCTIONS,
    "",
    "Context:",
    `attempt: ${attempt}`,
    `event.type: ${event.type}`,
    `event.body: ${event.body || "<EMPTY>"}`,
    `event.metadata: ${metadata}`,
    "replyDecision:",
    JSON.stringify(ReplyDecisionSchema.parse(replyDecision)),
    "candidateThought:",
    JSON.stringify(ThoughtSchema.parse(thought)),
  ];

  if (priorRejectionReasons.length > 0) {
    sections.push(
      "",
      "Prior Rejection Reasons (avoid repeating these issues):",
      ...priorRejectionReasons.map((r, i) => `#${i + 1}: ${r}`),
    );
  }

  sections.push(
    "",
    "Return ONLY the JSON object matching ThoughtEvaluationSchema.",
  );

  return sections.join("\n");
}

/**
 * Agent that performs acceptance / rejection on candidate thoughts.
 */
export const thoughtEvaluationAgent = new Agent({
  name: "thought-eval-agent",
  description:
    "Evaluates internal candidate thoughts, accepting or rejecting with concise reasoning.",
  instructions: THOUGHT_EVAL_AGENT_INSTRUCTIONS,
  model: openai("gpt-4o-mini"),
  defaultGenerateOptions: {
    output: ThoughtEvaluationSchema,
  },
});

/**
 * High-level helper to evaluate a thought using the agent and prompt builder.
 *
 * Fast-path: If the thought is empty (should not happen post validation), reject
 * without LLM round-trip to save latency.
 */
export async function evaluateThought(
  event: InboundEvent,
  replyDecision: ReplyDecision,
  thought: Thought,
  options: BuildThoughtEvaluationPromptOptions,
): Promise<ThoughtEvaluation> {
  if (!thought.thought || thought.thought.trim().length === 0) {
    return {
      accepted: false,
      reason: "Empty thought",
      improvements: "Generate a concise, grounded reasoning snippet.",
    };
  }

  const prompt = buildThoughtEvaluationPrompt(
    event,
    replyDecision,
    thought,
    options,
  );

  const result = await thoughtEvaluationAgent.generate(prompt, {
    output: ThoughtEvaluationSchema,
  });

  return ThoughtEvaluationSchema.parse(await result.object);
}

/**
 * Convenience wrapper variant that validates unknown inputs for boundary usage.
 */
export async function evaluateThoughtFromUnknown(
  rawEvent: unknown,
  rawDecision: unknown,
  rawThought: unknown,
  options: BuildThoughtEvaluationPromptOptions,
): Promise<ThoughtEvaluation> {
  const event = InboundEventSchema.parse(rawEvent);
  const decision = ReplyDecisionSchema.parse(rawDecision);
  const thought = ThoughtSchema.parse(rawThought);
  return evaluateThought(event, decision, thought, options);
}
