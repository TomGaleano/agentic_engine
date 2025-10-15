# Iterative Reply Workflow (Database‑Free Minimal Setup)

A lean, typed, iterative reasoning workflow that:
1. Determines whether an inbound event warrants a reply.
2. If a reply is needed, iteratively generates and evaluates internal “thoughts” until one is accepted or a max attempt budget is reached.
3. Optionally generates a final concise user-facing response.

All legacy “Decision → Evaluation → Contract → Response” artifacts and any database/storage integration have been removed to keep the repository focused and portable.

---

## Features

- Fast binary reply decision (skip downstream LLM cost when not needed).
- Iterative refinement loop (generate → evaluate) with bounded attempts.
- Transparent iteration & timing metadata.
- Database‑free: no libSQL / file persistence required.
- Fully typed with Zod schemas for inputs, intermediate artifacts, and output.

---

## Tech Stack

- Node.js 20+
- TypeScript
- Mastra (`@mastra/core`) for workflow + agents orchestration
- Zod for schema validation
- OpenAI (via `@ai-sdk/openai`) for model calls
- Pino logger (console only, ephemeral)

---

## Installation

```bash
npm install
```

## Environment

Create a `.env` file:

```bash
OPENAI_API_KEY=sk-your-openai-key
```

The workflow will throw if `OPENAI_API_KEY` is missing.

---

## Running the Workflow

### 1. CLI (direct execution)

Run with a JSON event payload:

```bash
npm run workflow -- --event '{"type":"user_question","body":"What is the current release status?"}'
```

### 2. Dev server (Mastra playground)

```bash
npm run dev
```

Then open:  
- Workflows UI: http://localhost:4111/workflows  
Select `iterative-reply-workflow` and provide input JSON:

```json
{
  "event": {
    "type": "user_question",
    "body": "What is the current release status?"
  }
}
```

(Optional) You may add `"maxAttempts": 6` at top-level if experimenting via API (the CLI wrapper currently only passes the `event` object).

### 3. Build & run compiled output

```bash
npm run build
node dist/index.js --event '{"type":"user_question","body":"Status update?"}'
```

---

## Input Schema

```ts
{
  event: {
    type: string;         // Short classifier for the inbound event
    body: string;         // The textual content / question / message
    metadata?: object;    // Arbitrary context (optional)
  };
  maxAttempts?: number;   // (1..10) optional override for iterative thought attempts (default 4)
}
```

---

## Output Schema (Successful Run)

```ts
{
  replyDecision: {
    reply: boolean;        // Whether a reply should be produced
    reason: string;        // Concise justification
  };
  iterations?: Array<{
    attempt: number;       // 1-based attempt number
    thought: string;       // Candidate internal reasoning
    evaluation: {
      accepted: boolean;
      reason: string;
      improvements?: string;
    };
    genMs: number;         // Generation latency (ms)
    evalMs: number;        // Evaluation latency (ms)
  }>;
  acceptedThought?: { thought: string };        // Present only if one was accepted
  writer?: { response: string };                // Present only if replyDecision.reply && acceptedThought
  meta: {
    attemptsUsed: number;  // How many iterations were executed
    maxAttempts: number;   // Attempt budget
    accepted: boolean;     // Whether a thought was accepted
    truncated: boolean;    // Reserved for future cut-off signaling (always false now)
  };
  timings: {
    decisionMs?: number;   // Time spent deciding reply necessity
    iterations: Array<{
      attempt: number;
      genMs: number;
      evalMs: number;
    }>;
    writerMs?: number;     // Time spent producing final response
    totalMs: number;       // Aggregate (approximate) end-to-end time
  };
  event: {
    type: string;
    body: string;
    metadata?: object;
  };
}
```

### Short-Circuit Case (reply = false)

If `replyDecision.reply` is `false`, the workflow returns immediately:

```json
{
  "replyDecision": { "reply": false, "reason": "Empty body" },
  "meta": {
    "attemptsUsed": 0,
    "maxAttempts": 4,
    "accepted": false,
    "truncated": false
  },
  "timings": {
    "decisionMs": 42,
    "iterations": [],
    "totalMs": 42
  },
  "event": { "type": "user_question", "body": "" }
}
```

---

## Example (Reply Path)

Command:
```bash
npm run workflow -- --event '{"type":"user_question","body":"What is the current release status?"}'
```

Possible Output (truncated illustration):
```json
{
  "replyDecision": {
    "reply": true,
    "reason": "Direct, answerable status inquiry"
  },
  "iterations": [
    {
      "attempt": 1,
      "thought": "Summarize current release phase and next milestone.",
      "evaluation": {
        "accepted": true,
        "reason": "Clear, scope-limited and user-ready."
      },
      "genMs": 318,
      "evalMs": 204
    }
  ],
  "acceptedThought": {
    "thought": "Summarize current release phase and next milestone."
  },
  "writer": {
    "response": "We are in final QA for the upcoming release; polishing test coverage and targeting a freeze by Friday."
  },
  "meta": {
    "attemptsUsed": 1,
    "maxAttempts": 4,
    "accepted": true,
    "truncated": false
  },
  "timings": {
    "decisionMs": 122,
    "iterations": [
      { "attempt": 1, "genMs": 318, "evalMs": 204 }
    ],
    "writerMs": 190,
    "totalMs": 834
  },
  "event": {
    "type": "user_question",
    "body": "What is the current release status?"
  }
}
```

---

## Project Structure

```
src/
├── mastra/
│   ├── agents/
│   │   ├── reply-decision-agent.ts
│   │   ├── thought-agent.ts
│   │   ├── thought-eval-agent.ts
│   │   └── writer-agent.ts
│   ├── workflows/
│   │   └── iterative-reply-workflow.ts
│   ├── utils/
│   │   └── metrics.ts
│   └── index.ts              # Mastra instance (no external storage)
├── schemas/
│   └── artifacts.ts          # Iterative workflow schemas
├── index.ts                  # CLI runner
└── ...
```

---

## Scripts

| Script              | Purpose |
| ------------------- | ------- |
| `npm run workflow`  | Execute workflow once from CLI (expects --event) |
| `npm run dev`       | Start Mastra dev server + playground |
| `npm run build`     | Builds the project for production |
| `npm start`         | Run compiled dist/index.js |
| `npm test`          | Run tests (if/when added) |

---

## Configuration & Tuning

| Parameter      | How to Set                               | Effect |
| -------------- | ----------------------------------------- | ------ |
| `OPENAI_API_KEY` | `.env`                                   | Enables LLM calls |
| `maxAttempts`  | Include in workflow input (dev UI / API) | Upper bound on thought iterations (default 4) |

---

## Extending

Ideas:
- Add rejection reason clustering to avoid repetitive generation.
- Inject domain-specific context (knowledge snippets) into prompts.
- Add safety / compliance evaluation step before writer.
- Export metrics to a dashboard (currently only local timing accumulation).

---

## Testing (Not Included Yet)

You can add a simple Vitest spec:

```ts
// example: tests/parse.spec.ts
import { parseInboundEvent } from "../src/schemas/artifacts";

test("parses event", () => {
  expect(
    parseInboundEvent({ type: "t", body: "hello" }).type
  ).toBe("t");
});
```

Run:
```bash
npm test
```

---

## Design Principles

- Fail Fast: Input validation via Zod upfront.
- Cost Aware: Skip downstream model calls when reply not needed.
- Structured Transparency: Every attempt & timing is exposed.
- Database Optionality: No persistent layer required to experiment.

---

## License

ISC

---

## Quick Reference

```bash
# Install
npm install

# Set API key
echo 'OPENAI_API_KEY=sk-your-key' > .env

# Run one-off workflow
npm run workflow -- --event '{"type":"user_question","body":"Status?"}'

# Start playground
npm run dev
```

---

Feel free to request enhancements (README badges, test scaffolding, prompt docs, etc.).