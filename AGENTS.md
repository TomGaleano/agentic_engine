# Repository Guidelines

## Project Structure & Module Organization
The application code lives in `src/`, with Mastra integrations under `src/mastra/`. Agents sit in `src/mastra/agents/` (e.g., `reply-decision-agent.ts`), shared helpers in `src/mastra/utils/`, and workflows in `src/mastra/workflows/`. Schemas and Zod validators are grouped under `src/schemas/`.

## Build, Test, and Development Commands
- `npm run dev` spins up the Mastra development loop for live agent iteration. This is a standard Mastra command.
- `npm run build` compiles the project's workflows for deployment. This is a project-specific script.
- `npm test` runs the project's test suite using Vitest. Use `npm test -- --watch` for TDD. This is a project-specific script.
- `npm run workflow:test` executes the main workflow entry point (`src/index.ts`) for a dry run. This is a project-specific script.
- `npm run verify` performs environment and dependency sanity checks. This is a project-specific script; run it before submitting a pull request.

## Coding Style & Naming Conventions
Target Node.js ≥20.9 and TypeScript 5.9 with ES2022 modules. Follow the existing 2-space indentation, prefer explicit return types on exported functions, and keep agent filenames in kebab-case (e.g., `thought-eval-agent.ts`). Validate input with Zod where possible and centralize shared constants in `src/mastra/utils/`. Run `npm run lint` before committing once linting is added to the scripts.



## Commit & Pull Request Guidelines
Adopt conventional commit prefixes (`feat:`, `fix:`, `chore:`) to keep the changelog readable. Keep commits scoped to a single concern and include reproduction steps in the body when fixing bugs. PRs should describe the behavior change, link the relevant issue, and call out environment or schema updates. Include screenshots or terminal output for workflow changes that affect runtime behavior.

## Environment & Configuration
Load secrets through `.env`; populate `OPENAI_API_KEY` and any database connection strings before running workflows. Never commit `.env` files. When introducing new configuration, document the variables in `README.md` and update `src/verify-setup.ts` so `npm run verify` fails fast when required settings are missing.
