import { Mastra } from "@mastra/core/mastra";
import { PinoLogger } from "@mastra/loggers";
// (LibSQLStore removed; using default in-memory storage)

import { iterativeReplyWorkflow } from "./workflows/iterative-reply-workflow";

import { replyDecisionAgent } from "./agents/reply-decision-agent";
import { thoughtAgent } from "./agents/thought-agent";
import { thoughtEvaluationAgent } from "./agents/thought-eval-agent";
import { writerAgent } from "./agents/writer-agent";

export const mastra = new Mastra({
  workflows: {
    iterativeReplyWorkflow,
  },
  agents: {
    replyDecisionAgent,
    thoughtAgent,
    thoughtEvaluationAgent,
    writerAgent,
  },
  // storage removed to rely on framework default ephemeral storage
  logger: new PinoLogger({
    name: "Mastra",
    level: "info",
  }),
  telemetry: {
    // Telemetry is deprecated and will be removed in the Nov 4th release
    enabled: false,
  },
  observability: {
    // Enables DefaultExporter and CloudExporter for AI tracing
    default: { enabled: true },
  },
});
