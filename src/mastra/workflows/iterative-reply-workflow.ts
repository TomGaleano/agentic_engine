/**
 * Iterative Reply Workflow
 *
 * Implements an iterative reasoning loop for generating a high-quality user-facing reply:
 *
 *   1. replyDecisionStep: Decide whether the inbound event warrants a reply (reply / reason).
 *   2. If reply == false -> short-circuit and output decision only (no LLM wasted downstream).
 *   3. If reply == true:
 *        - Repeatedly generate a candidate internal thought (thoughtAgent)
 *        - Evaluate it (thoughtEvaluationAgent)
 *        - Continue until accepted OR maxAttempts reached.
 *   4. If a thought is accepted -> writerAgent crafts final concise response.
 *   5. Emit structured JSON capturing iterations, timings, and final response (if any).
 *
 * Mastra Features Used:
 *  - createWorkflow / createStep
 *  - Branching via .branch()
 *  - Loop via .dountil() with nested workflow
 *  - Typed Zod schemas for all inputs/outputs
 *
 * NOTE:
 *  - This workflow intentionally focuses on the iterative reply pipeline and does
 *    NOT produce the earlier Decision/Eval/Contract artifacts from the minimal core.
 *  - It co-exists alongside the previous workflow; they can be unified later if desired.
 */

import { createWorkflow, createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { InboundEventSchema, InboundEvent } from "../../schemas/artifacts";
import {
  replyDecisionAgent,
  buildReplyDecisionPrompt,
  ReplyDecisionSchema,
  type ReplyDecision,
} from "../agents/reply-decision-agent";
import {
  thoughtAgent,
  buildThoughtPrompt,
  ThoughtSchema,
  type Thought,
} from "../agents/thought-agent";
import {
  thoughtEvaluationAgent,
  buildThoughtEvaluationPrompt,
  ThoughtEvaluationSchema,
  type ThoughtEvaluation,
} from "../agents/thought-eval-agent";
import {
  writerAgent,
  buildWriterPrompt,
  WriterResponseSchema,
  type WriterResponse,
} from "../agents/writer-agent";
import { startTimer, stopTimer } from "../utils/metrics";

/* -------------------------------------------------------------------------- */
/*  Configuration Constants                                                    */
/* -------------------------------------------------------------------------- */

const MAX_THOUGHT_ATTEMPTS_DEFAULT = 4;

/* -------------------------------------------------------------------------- */
/*  Shared / Composite Schemas                                                */
/* -------------------------------------------------------------------------- */

const WorkflowInputSchema = z.object({
  event: InboundEventSchema,
  maxAttempts: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(MAX_THOUGHT_ATTEMPTS_DEFAULT)
    .optional(),
});

const IterationRecordSchema = z.object({
  attempt: z.number().int().min(1),
  thought: ThoughtSchema.shape.thought,
  evaluation: ThoughtEvaluationSchema,
  genMs: z.number(),
  evalMs: z.number(),
});

const TimingsSchema = z.object({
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

const WorkflowOutputSchema = z.object({
  event: InboundEventSchema,
  replyDecision: ReplyDecisionSchema,
  iterations: z.array(IterationRecordSchema).optional(),
  acceptedThought: ThoughtSchema.optional(),
  writer: WriterResponseSchema.optional(),
  meta: z.object({
    attemptsUsed: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    accepted: z.boolean(),
    truncated: z.boolean().optional(), // future use
  }),
  timings: TimingsSchema,
});

/* -------------------------------------------------------------------------- */
/*  Step: Reply Decision                                                       */
/* -------------------------------------------------------------------------- */

const replyDecisionStep = createStep({
  id: "replyDecision",
  description: "Decide whether the event warrants a user-facing reply.",
  inputSchema: WorkflowInputSchema,
  outputSchema: z.object({
    event: InboundEventSchema,
    replyDecision: ReplyDecisionSchema,
    maxAttempts: z.number().int().min(1),
    timings: z.object({
      decisionMs: z.number(),
    }),
  }),
  execute: async ({ inputData }) => {
    const { event } = inputData;
    const maxAttempts = inputData.maxAttempts ?? MAX_THOUGHT_ATTEMPTS_DEFAULT;

    const decisionTimer = startTimer();
    // Fast-path empty body => avoid model call
    let replyDecision: ReplyDecision;
    if (!event.body || event.body.trim().length === 0) {
      replyDecision = { reply: false, reason: "Empty body" };
    } else {
      const result = await replyDecisionAgent.generate(
        buildReplyDecisionPrompt(event),
        {
          output: ReplyDecisionSchema,
        },
      );
      replyDecision = ReplyDecisionSchema.parse(await result.object);
    }
    const decisionMs = stopTimer(decisionTimer);

    /* --------------------------------------------------------------------
     * libSQL repository integration (lazy dynamic import).
     *  - Ensures a global remote libSQL repo is initialized (env: LIBSQL_URL).
     *  - Seeds record (status=received) if new.
     *  - Immediately updates status to decision_made or no_reply.
     *  - Description = replyDecision.reason.
     * ------------------------------------------------------------------ */
    let workflowId =
      (event as any).metadata && (event as any).metadata.workflowId;
    if (!workflowId) {
      workflowId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `wf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      if ((event as any).metadata) {
        (event as any).metadata.workflowId = workflowId;
      } else {
        (event as any).metadata = { workflowId };
      }
    }

    // Persistence layer (libsql/file repositories) removed for database-free minimalist setup.

    return {
      event,
      replyDecision,
      maxAttempts,
      timings: { decisionMs },
    };
  },
});

/* -------------------------------------------------------------------------- */
/*  Nested Workflow: Thought Iteration Loop                                   */
/* -------------------------------------------------------------------------- */
/**
 * The loop workflow input shape mirrors the evolving iteration context.
 */
const ThoughtLoopContextSchema = z.object({
  event: InboundEventSchema,
  replyDecision: ReplyDecisionSchema,
  maxAttempts: z.number().int().min(1),
  attempt: z.number().int().min(1),
  iterations: z.array(IterationRecordSchema).default([]),
  acceptedThought: ThoughtSchema.optional(),
  priorRejectionReasons: z.array(z.string()).default([]),
  timings: z.object({
    decisionMs: z.number().optional(),
    // iteration timings appended externally
    iterations: z
      .array(
        z.object({
          attempt: z.number(),
          genMs: z.number(),
          evalMs: z.number(),
        }),
      )
      .default([]),
  }),
});

const generateThoughtStep = createStep({
  id: "generateThought",
  description:
    "Generate a candidate internal thought for potential acceptance.",
  inputSchema: ThoughtLoopContextSchema,
  outputSchema: ThoughtLoopContextSchema.extend({
    thought: ThoughtSchema,
    genMs: z.number(),
  }),
  execute: async ({ inputData }) => {
    const {
      event,
      replyDecision,
      attempt,
      iterations,
      priorRejectionReasons,
      acceptedThought,
      maxAttempts,
      timings,
    } = inputData;

    if (acceptedThought) {
      // Passthrough if already accepted (should normally be short-circuited by loop condition).
      return {
        ...inputData,
        thought: { thought: acceptedThought.thought },
        genMs: 0,
      };
    }

    const genTimer = startTimer();
    const result = await thoughtAgent.generate(
      buildThoughtPrompt(event, replyDecision, {
        attempt,
        rejected: iterations.map((i) => i.thought),
      }),
      { output: ThoughtSchema },
    );
    const thought = ThoughtSchema.parse(await result.object);
    const genMs = stopTimer(genTimer);

    return {
      // minimal context needed for evaluation phase
      event,
      replyDecision,
      maxAttempts,
      attempt,
      iterations,
      acceptedThought,
      priorRejectionReasons,
      timings,
      thought,
      genMs,
    };
  },
});

const evaluateThoughtStep = createStep({
  id: "evaluateThought",
  description:
    "Evaluate the candidate thought and accept or provide improvements.",
  inputSchema: generateThoughtStep.outputSchema,
  outputSchema: ThoughtLoopContextSchema,
  execute: async ({ inputData }) => {
    const {
      event,
      replyDecision,
      maxAttempts,
      attempt,
      iterations,
      thought,
      genMs,
      priorRejectionReasons,
      acceptedThought,
      timings,
    } = inputData;

    if (acceptedThought) {
      return {
        event,
        replyDecision,
        maxAttempts,
        attempt,
        iterations,
        acceptedThought,
        priorRejectionReasons,
        timings,
      };
    }

    const evalTimer = startTimer();
    const evalResult = await thoughtEvaluationAgent.generate(
      buildThoughtEvaluationPrompt(event, replyDecision, thought, {
        attempt,
        priorRejectionReasons,
      }),
      { output: ThoughtEvaluationSchema },
    );
    const evaluation = ThoughtEvaluationSchema.parse(await evalResult.object);
    const evalMs = stopTimer(evalTimer);

    const newIterations = [
      ...iterations,
      {
        attempt,
        thought: thought.thought,
        evaluation,
        genMs,
        evalMs,
      },
    ];

    let newAcceptedThought: Thought | undefined = acceptedThought;
    let newPriorRejectionReasons = [...priorRejectionReasons];

    if (evaluation.accepted) {
      newAcceptedThought = thought;
    } else {
      newPriorRejectionReasons.push(evaluation.reason);
    }

    return {
      event,
      replyDecision,
      maxAttempts,
      attempt: attempt + 1,
      iterations: newIterations,
      acceptedThought: newAcceptedThought,
      priorRejectionReasons: newPriorRejectionReasons,
      timings: {
        ...timings,
        iterations: [...timings.iterations, { attempt, genMs, evalMs }],
      },
    };
  },
});

/**
 * Construct the loop workflow:
 *  - Repeatedly runs generateThought -> evaluateThought
 *  - Terminates once a thought is accepted OR attempt > maxAttempts
 */
// (removed unused thoughtLoopWorkflow - iteration handled directly within iterativeLoopStep)

/* -------------------------------------------------------------------------- */
/*  Step: Iterative Thought Loop Execution                                    */
/* -------------------------------------------------------------------------- */

const iterativeLoopStep = createStep({
  id: "iterativeLoop",
  description:
    "Execute iterative (generate -> evaluate) loop until acceptance or max attempts.",
  inputSchema: replyDecisionStep.outputSchema,
  outputSchema: z.object({
    event: InboundEventSchema,
    replyDecision: ReplyDecisionSchema,
    iterations: z.array(IterationRecordSchema),
    acceptedThought: ThoughtSchema.optional(),
    maxAttempts: z.number().int().min(1),
    timings: z.object({
      decisionMs: z.number(),
      iterations: z
        .array(
          z.object({
            attempt: z.number(),
            genMs: z.number(),
            evalMs: z.number(),
          }),
        )
        .default([]),
    }),
  }),
  execute: async ({ inputData, mastra }) => {
    const {
      event,
      replyDecision,
      maxAttempts,
      timings: { decisionMs },
    } = inputData;

    // Initialize loop state
    let context: z.infer<typeof ThoughtLoopContextSchema> = {
      event,
      replyDecision,
      maxAttempts,
      attempt: 1,
      iterations: [],
      acceptedThought: undefined,
      priorRejectionReasons: [],
      timings: {
        decisionMs,
        iterations: [],
      },
    };

    // Run loop manually using workflow's .dountil semantics:
    // Because createWorkflow().dountil(...) would require an external map,
    // we simulate by repeatedly invoking the nested workflow steps with
    // the current context until condition met.
    while (!context.acceptedThought && context.attempt <= maxAttempts) {
      // Execute nested workflow steps sequentially
      // (simulate run - for richer telemetry a real nested workflow run can be used)
      const genOut = await generateThoughtStep.execute({
        inputData: context,
        mastra,
        runId: "thought-loop-run",
      } as any);
      const evalOut = await evaluateThoughtStep.execute({
        inputData: genOut,
        mastra,
        runId: "thought-loop-run",
      } as any);
      context = evalOut;
    }

    return {
      event,
      replyDecision,
      iterations: context.iterations,
      acceptedThought: context.acceptedThought,
      maxAttempts,
      timings: {
        decisionMs,
        iterations: context.timings.iterations,
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/*  Step: Writer (conditional)                                                 */
/* -------------------------------------------------------------------------- */

const writerStep = createStep({
  id: "writer",
  description:
    "Transform accepted internal thought into final user-facing response (if available).",
  inputSchema: iterativeLoopStep.outputSchema,
  outputSchema: z.object({
    event: InboundEventSchema,
    replyDecision: ReplyDecisionSchema,
    iterations: z.array(IterationRecordSchema),
    acceptedThought: ThoughtSchema.optional(),
    writer: WriterResponseSchema.optional(),
    maxAttempts: z.number().int().min(1),
    timings: z.object({
      decisionMs: z.number(),
      iterations: z
        .array(
          z.object({
            attempt: z.number(),
            genMs: z.number(),
            evalMs: z.number(),
          }),
        )
        .default([]),
      writerMs: z.number().optional(),
    }),
  }),
  execute: async ({ inputData }) => {
    const {
      event,
      replyDecision,
      iterations,
      acceptedThought,
      maxAttempts,
      timings,
    } = inputData;

    if (!acceptedThought) {
      return {
        event,
        replyDecision,
        iterations,
        acceptedThought,
        writer: undefined,
        maxAttempts,
        timings,
      };
    }

    const writerTimer = startTimer();
    const result = await writerAgent.generate(
      buildWriterPrompt(event, acceptedThought, { attempt: 1 }),
      { output: WriterResponseSchema },
    );
    const writer = WriterResponseSchema.parse(await result.object);
    const writerMs = stopTimer(writerTimer);

    return {
      event,
      replyDecision,
      iterations,
      acceptedThought,
      writer,
      maxAttempts,
      timings: {
        ...timings,
        writerMs,
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/*  Step: Finalize Output                                                      */
/* -------------------------------------------------------------------------- */

const finalizeStep = createStep({
  id: "finalize",
  description: "Assemble final structured workflow output & timings.",
  inputSchema: writerStep.outputSchema,
  outputSchema: WorkflowOutputSchema,
  execute: async ({ inputData }) => {
    const workflowEnd = Date.now();

    const {
      event,
      replyDecision,
      iterations,
      acceptedThought,
      writer,
      maxAttempts,
      timings,
    } = inputData;

    const attemptsUsed = iterations.length;
    const accepted = !!acceptedThought;
    const totalMsEstimate =
      (timings.decisionMs ?? 0) +
      timings.iterations.reduce((sum, t) => sum + t.genMs + t.evalMs, 0) +
      (timings.writerMs ?? 0);

    return WorkflowOutputSchema.parse({
      event,
      replyDecision,
      iterations: iterations.length > 0 ? iterations : undefined,
      acceptedThought: acceptedThought ? acceptedThought : undefined,
      writer: writer ?? undefined,
      meta: {
        attemptsUsed,
        maxAttempts,
        accepted,
        truncated: false,
      },
      timings: {
        decisionMs: timings.decisionMs,
        iterations: timings.iterations,
        writerMs: timings.writerMs,
        totalMs: totalMsEstimate,
      },
      // (Optional) workflowEnd not explicitly in schema; could be added if needed.
    });
  },
});

/* -------------------------------------------------------------------------- */
/*  Workflow Definition + Control Flow                                         */
/* -------------------------------------------------------------------------- */

export const iterativeReplyWorkflow = createWorkflow({
  id: "iterative-reply-workflow",
  description:
    "Determines if an event warrants a reply; if so, iteratively refines an internal thought until accepted, then writes a final response.",
  inputSchema: WorkflowInputSchema,
  outputSchema: WorkflowOutputSchema,
})
  .then(replyDecisionStep)
  .branch([
    // Branch A: reply=false -> short-circuit
    [
      async ({ inputData }) => !inputData.replyDecision.reply,
      createStep({
        id: "shortCircuitNoReply",
        description: "Bypass iterative flow when replyDecision.reply == false.",
        inputSchema: replyDecisionStep.outputSchema,
        outputSchema: WorkflowOutputSchema,
        execute: async ({ inputData }) => {
          const {
            event,
            replyDecision,
            maxAttempts,
            timings: { decisionMs },
          } = inputData;
          return WorkflowOutputSchema.parse({
            event,
            replyDecision,
            iterations: undefined,
            acceptedThought: undefined,
            writer: undefined,
            meta: {
              attemptsUsed: 0,
              maxAttempts,
              accepted: false,
              truncated: false,
            },
            timings: {
              decisionMs,
              iterations: [],
              writerMs: undefined,
              totalMs: decisionMs,
            },
          });
        },
      }),
    ],
    // Branch B: reply=true -> full iterative loop
    [
      async ({ inputData }) => inputData.replyDecision.reply,
      createWorkflow({
        id: "reply-branch",
        inputSchema: replyDecisionStep.outputSchema,
        outputSchema: WorkflowOutputSchema,
      })
        .then(iterativeLoopStep)
        .then(writerStep)
        .then(finalizeStep)
        .commit(),
    ],
  ])
  .commit();
