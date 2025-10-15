import { InboundEvent, WorkflowArtifacts } from "../../schemas/artifacts";

/**
 * Shape of the structured log record emitted for a processed inbound event.
 */
export interface ArtifactLogRecord {
  ts: string; // ISO timestamp of log emission
  correlationId: string;
  event: {
    type: string;
    hasBody: boolean;
    bodyChars: number;
  };
  decision: WorkflowArtifacts["decision"];
  evaluation: WorkflowArtifacts["evaluation"];
  contract: WorkflowArtifacts["deliverable"]["contract"];
  response: WorkflowArtifacts["deliverable"]["response"];
  timings?: {
    decisionMs?: number;
    evaluationMs?: number;
    deliveryMs?: number;
    totalMs?: number;
  };
  latencyFlag?: "simple-latency-breach";
}

/**
 * Generates a best‑effort correlation id when caller does not provide one.
 */
const makeCorrelationId = (): string => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    try {
      return crypto.randomUUID();
    } catch {
      /* ignore */
    }
  }
  return `corr_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
};

export interface LogArtifactsParams {
  event: InboundEvent;
  artifacts: WorkflowArtifacts;
  /**
   * Millisecond timings collected during the pipeline.
   */
  timings?: {
    decisionMs?: number;
    evaluationMs?: number;
    deliveryMs?: number;
    totalMs?: number;
  };
  /**
   * Optional externally generated correlation id to tie together
   * all artifacts and any downstream logs.
   */
  correlationId?: string;
  /**
   * Optional logger implementation (Pino-compatible subset).
   * Falls back to console if not supplied.
   */
  logger?: {
    info: (obj: any, msg?: string) => void;
    warn?: (obj: any, msg?: string) => void;
  };
}

/**
 * Emit a single structured log line containing all workflow artifacts
 * with a shared correlation id. Returns the correlation id used.
 *
 * - Flags SLA breach for simple (answer_now) cases exceeding 2000ms total.
 * - Ensures response length constraint is preserved in log record.
 */
export const logArtifacts = ({
  event,
  artifacts,
  timings,
  correlationId,
  logger,
}: LogArtifactsParams): string => {
  const corr = correlationId ?? makeCorrelationId();
  const { decision, evaluation, deliverable } = artifacts;

  const latencyFlag =
    evaluation.action === "answer_now" &&
    timings?.totalMs !== undefined &&
    timings.totalMs > 2000
      ? "simple-latency-breach"
      : undefined;

  const record: ArtifactLogRecord = {
    ts: new Date().toISOString(),
    correlationId: corr,
    event: {
      type: event.type,
      hasBody: !!event.body && event.body.trim().length > 0,
      bodyChars: event.body ? event.body.length : 0,
    },
    decision,
    evaluation,
    contract: deliverable.contract,
    response: deliverable.response,
    timings,
    latencyFlag,
  };

  const sink = logger ?? {
    info: (o: any, msg?: string) =>
      console.log(msg ? `${msg} ${JSON.stringify(o)}` : JSON.stringify(o)),
    warn: (o: any, msg?: string) =>
      console.warn(msg ? `${msg} ${JSON.stringify(o)}` : JSON.stringify(o)),
  };

  if (latencyFlag && sink.warn) {
    sink.warn(record, "minimal-core.artifacts.latency_breach");
  } else {
    sink.info(record, "minimal-core.artifacts");
  }

  return corr;
};
