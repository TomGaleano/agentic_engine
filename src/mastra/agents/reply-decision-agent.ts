import { Agent } from "@mastra/core/agent";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { InboundEvent, InboundEventSchema } from "../../schemas/artifacts";

/**
 * ReplyDecisionSchema
 *
 * Determines whether the agentic system should emit a user-facing reply for a
 * given inbound event (distinct from internal triage / logging decisions).
 *
 * Fields:
 *  - reply: boolean         Should a response be generated and sent?
 *  - reason: string         Concise justification referencing observable aspects of the event.
 *
 * Design Guidelines:
 *  - Keep reason short (< 160 chars) for downstream prompt efficiency.
 *  - Use deterministic, content-based heuristics (no hidden state).
 *  - Provide explicit negative rationale when reply = false (e.g. "Empty body",
 *    "Non-actionable status broadcast", etc.).
 */
export const ReplyDecisionSchema = z.object({
  reply: z.boolean(),
  reason: z.string().trim().min(1).max(160),
});
export type ReplyDecision = z.infer<typeof ReplyDecisionSchema>;

/**
 * Classification rubric (enforced via instructions, documented here for clarity):
 *
 * reply = true when:
 *  - The event is a direct question needing an answer.
 *  - The event explicitly requests clarification, status, or next steps.
 *  - The event contains a user-facing issue that warrants acknowledgment.
 *
 * reply = false when:
 *  - The body is empty / whitespace only.
 *  - The content is purely internal telemetry or log-like noise with no user ask.
 *  - The event duplicates recent acknowledged intent (idempotent suppression to be
 *    implemented later; for now, rely on explicit wording like "duplicate" / "repeat").
 *  - The event is informational with no action or question (e.g. "Build succeeded").
 */

/**
 * System / developer instructions for the reply decision agent.
 */
const REPLY_DECISION_INSTRUCTIONS = `
You decide whether to generate a USER-FACING reply for an inbound event.

Make a binary decision:
- reply=true  : The system should craft and send a short response to the requester.
- reply=false : The system should not reply (internal log only).

Strict criteria:
1. Empty or whitespace body -> reply=false, reason="Empty body".
2. Direct question (who/what/when/where/why/how, "?", or clear request) -> reply=true.
3. Clarification request (e.g. "Can you clarify...", "Need update on...", "Status of") -> reply=true.
4. Multi-step or complex request still needs an acknowledgment -> reply=true.
5. Purely informational / broadcast without a question or request -> reply=false.
6. Ambiguous minimal tokens like "update", "??", "asap" without context -> reply=false (insufficient context).
7. Severe or urgent tone with action required (e.g. "Prod is down", "Customer blocked") -> reply=true.

Output ONLY valid JSON:
{
  "reply": <true|false>,
  "reason": "<concise justification referencing event content>"
}

Do NOT include markdown, commentary, or extra keys.
`.trim();

/**
 * Construct the prompt to pass to the reply-decision agent.
 *
 * Centralizing this builder allows the workflow (or tests) to reuse identical
 * deterministic formatting while keeping the workflow implementation lightweight.
 */
export const buildReplyDecisionPrompt = (event: InboundEvent): string => {
  const metadata =
    event.metadata && Object.keys(event.metadata).length > 0
      ? JSON.stringify(event.metadata, null, 2)
      : "null";

  return [
    REPLY_DECISION_INSTRUCTIONS,
    "",
    "Event Payload:",
    `type: ${event.type}`,
    `body: ${event.body || "<EMPTY>"}`,
    `metadata: ${metadata}`,
    "",
    "Return ONLY the JSON object described.",
  ].join("\n");
};

/**
 * Runtime guard to parse / validate an arbitrary object as a ReplyDecision.
 * (Optional external use by tests or workflow normalization.)
 */
export const parseReplyDecision = (input: unknown): ReplyDecision =>
  ReplyDecisionSchema.parse(input);

/**
 * replyDecisionAgent
 *
 * A lightweight agent that emits a JSON classification derived from the
 * ReplyDecisionSchema. It relies purely on the provided event context and
 * deterministic textual heuristics articulated in its instructions & prompt.
 */
export const replyDecisionAgent = new Agent({
  name: "reply-decision-agent",
  description:
    "Determines if an inbound event warrants a user-facing reply (binary decision with reason).",
  instructions: REPLY_DECISION_INSTRUCTIONS,
  model: openai("gpt-4o-mini"),
  defaultGenerateOptions: {
    output: ReplyDecisionSchema,
  },
});

/**
 * Convenience high-level helper for callers that already validated an InboundEvent.
 * This encapsulates building the prompt + generating + parsing in one function.
 */
export async function decideReply(event: InboundEvent): Promise<ReplyDecision> {
  // Base fast-path for empty body without consuming model tokens.
  if (!event.body || event.body.trim().length === 0) {
    return { reply: false, reason: "Empty body" };
  }

  const result = await replyDecisionAgent.generate(
    buildReplyDecisionPrompt(event),
    {
      output: ReplyDecisionSchema,
    },
  );
  return ReplyDecisionSchema.parse(await result.object);
}

/**
 * Type-safe wrapper that validates the inbound input *and then* performs the decision.
 * This can be useful for CLI / boundary layer code.
 */
export async function decideReplyFromUnknown(
  raw: unknown,
): Promise<ReplyDecision> {
  const event = InboundEventSchema.parse(raw);
  return decideReply(event);
}
