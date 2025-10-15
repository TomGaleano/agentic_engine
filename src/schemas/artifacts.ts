/**
 * Iterative Reply Workflow Schemas
 *
 * Provides Zod schemas + parsers for:
 *  - InboundEvent
 *  - ReplyDecision
 *  - Thought / ThoughtEvaluation
 *  - WriterResponse
 *  - IterationRecord + timings + aggregate output
 *
 * Legacy artifact schemas have been removed to keep the repository minimal and database‑free.
 */
import { z } from "zod";

/* -------------------------------------------------------------------------- */
/*  Shared Enumerations                                                       */
/* -------------------------------------------------------------------------- */

export const ChannelSchema = z.enum(["external", "internal", "log"]);

/* -------------------------------------------------------------------------- */
/*  Base Event                                                                */
/* -------------------------------------------------------------------------- */

export const InboundEventSchema = z.object({
  type: z.string().trim().min(1).max(100),
  body: z.string().trim().max(2000),
  metadata: z.record(z.unknown()).optional(),
});
export type InboundEvent = z.infer<typeof InboundEventSchema>;

/* ========================================================================== */
/*  DEPRECATED LEGACY (Minimal Agentic Core)                                  */
/* ========================================================================== */
/**
 * @deprecated Use ReplyDecisionSchema instead for new development.
 */
// DecisionSchema removed (legacy)
/**
 * @deprecated Superseded by iterative thought + evaluation pipeline.
 */
// EvaluationSchema removed (legacy)
/**
 * @deprecated Legacy execution contract (no longer produced in iterative workflow).
 */
// ContractSchema removed (legacy)
/**
 * @deprecated Use WriterResponseSchema for final user response in iterative workflow.
 */
// ResponseSchema removed (legacy)
/**
 * @deprecated Legacy aggregate deliverable.
 */
// DeliverableSchema removed (legacy)
/**
 * @deprecated Legacy workflow aggregate.
 */
// WorkflowArtifactsSchema removed (legacy)

/* ========================================================================== */
/*  ITERATIVE REPLY WORKFLOW SCHEMAS                                          */
/* ========================================================================== */

/**
 * Binary decision whether to emit a user-facing reply.
 */
export const ReplyDecisionSchema = z.object({
  reply: z.boolean(),
  reason: z.string().trim().min(1).max(160),
});
export type ReplyDecision = z.infer<typeof ReplyDecisionSchema>;

/**
 * Internal reasoning snippet (NOT user-facing).
 */
export const ThoughtSchema = z.object({
  thought: z.string().trim().min(1).max(400),
});
export type Thought = z.infer<typeof ThoughtSchema>;

/**
 * Evaluation of a candidate Thought.
 */
export const ThoughtEvaluationSchema = z.object({
  accepted: z.boolean(),
  reason: z.string().trim().min(1).max(200),
  improvements: z.string().trim().min(1).max(400).optional(),
});
export type ThoughtEvaluation = z.infer<typeof ThoughtEvaluationSchema>;

/**
 * Final user-facing response.
 */
export const WriterResponseSchema = z.object({
  response: z.string().trim().min(1).max(300),
});
export type WriterResponse = z.infer<typeof WriterResponseSchema>;

/**
 * Single iteration record (generation + evaluation pass).
 */
export const IterationRecordSchema = z.object({
  attempt: z.number().int().min(1),
  thought: ThoughtSchema.shape.thought,
  evaluation: ThoughtEvaluationSchema,
  genMs: z.number(),
  evalMs: z.number(),
});
export type IterationRecord = z.infer<typeof IterationRecordSchema>;

/**
 * Timing summary for the iterative reply workflow.
 */
export const IterativeTimingsSchema = z.object({
  decisionMs: z.number().optional(),
  iterations: z.array(
    z.object({
      attempt: z.number(),
      genMs: z.number(),
      evalMs: z.number(),
    }),
  ),
  writerMs: z.number().optional(),
  totalMs: z.number(),
});

/**
 * Iterative workflow output aggregate.
 */
export const IterativeReplyOutputSchema = z.object({
  event: InboundEventSchema,
  replyDecision: ReplyDecisionSchema,
  iterations: z.array(IterationRecordSchema).optional(),
  acceptedThought: ThoughtSchema.optional(),
  writer: WriterResponseSchema.optional(),
  meta: z.object({
    attemptsUsed: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    accepted: z.boolean(),
    truncated: z.boolean().optional(),
  }),
  timings: IterativeTimingsSchema,
});
export type IterativeReplyOutput = z.infer<typeof IterativeReplyOutputSchema>;

/* -------------------------------------------------------------------------- */
/*  Types (Legacy + New)                                                      */
/* -------------------------------------------------------------------------- */

// Legacy types pruned; iterative workflow only.

/* -------------------------------------------------------------------------- */
/*  Parsing Helpers                                                           */
/* -------------------------------------------------------------------------- */

export const parseInboundEvent = (input: unknown): InboundEvent =>
  InboundEventSchema.parse(input);

export const parseReplyDecision = (input: unknown): ReplyDecision =>
  ReplyDecisionSchema.parse(input);
export const parseThought = (input: unknown): Thought =>
  ThoughtSchema.parse(input);
export const parseThoughtEvaluation = (input: unknown): ThoughtEvaluation =>
  ThoughtEvaluationSchema.parse(input);
export const parseWriterResponse = (input: unknown): WriterResponse =>
  WriterResponseSchema.parse(input);
export const parseIterationRecord = (input: unknown): IterationRecord =>
  IterationRecordSchema.parse(input);
export const parseIterativeReplyOutput = (
  input: unknown,
): IterativeReplyOutput => IterativeReplyOutputSchema.parse(input);

/* -------------------------------------------------------------------------- */
/*  Bundled Exports                                                           */
/* -------------------------------------------------------------------------- */

export const Schemas = {
  // Shared
  ChannelSchema,
  InboundEventSchema,
  // Iterative
  ReplyDecisionSchema,
  ThoughtSchema,
  ThoughtEvaluationSchema,
  WriterResponseSchema,
  IterationRecordSchema,
  IterativeReplyOutputSchema,
  IterativeTimingsSchema,
};

export const Parsers = {
  // Shared
  parseInboundEvent,
  // Iterative
  parseReplyDecision,
  parseThought,
  parseThoughtEvaluation,
  parseWriterResponse,
  parseIterationRecord,
  parseIterativeReplyOutput,
};
