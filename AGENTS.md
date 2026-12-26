# HookRelay agent instructions

Read [SPEC.md](SPEC.md) before changing code. Use its acceptance cases as the source of truth. Keep changes scoped to the current task and verify through the real entry points.

## Find the code

| Area                               | Files                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Dashboard, app shell and styles    | `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`. See [UI/UX handoff](docs/UI-UX.md).                 |
| HTTP entry points and demo session | `src/app/api/**/route.ts`, `src/server/http.ts`, `src/server/event.ts`.                                              |
| Worker, signing and retry policy   | `src/instrumentation.ts`, `src/server/service.ts`, `src/server/policy.ts`.                                           |
| Durable state and migrations       | `src/server/store.ts`, `src/server/db.ts`, `src/server/schema.ts`, `drizzle/`.                                       |
| Tests                              | `test/policy.test.ts` (unit), `test/relay.integration.test.ts` (Postgres/Redis), `test/relay.e2e.spec.ts` (browser). |
| Local verification and CI          | `scripts/verify.mjs`, `compose.yml`, `playwright.config.ts`, `.github/workflows/check.yml`.                          |

Use Node 22.22.0 and `npm ci`. Run `npm run verify` for formatting, typed lint, type checking and unit tests. Run `npm run verify:integration` for an isolated database and queue, migration, integration tests, production build and browser replay. The [UI/UX handoff](docs/UI-UX.md#local-preview-and-browser-verification) explains browser setup. CI runs both commands.

Name new real-service test files `*.integration.test.ts` so they run with the disposable stack.

## Tool practices

| Tool                      | How to work with it                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js, npm, TypeScript  | Pin the verified Node 22 version and commit the npm lockfile. Use `npm ci` in CI. Enable strict TypeScript and type-aware ESLint for TypeScript source. Validate HTTP inputs and environment variables at their boundaries. Keep secrets in server-only modules and show placeholders in `.env.example`.                                            |
| Next.js, React, Tailwind  | Keep DB, queue, and signing logic on the Node server. Start the worker through Node-only instrumentation, with a process-local startup guard and graceful shutdown. Keep client components focused on interaction. Use semantic controls, keyboard-accessible inspector behavior, and clear waking, retry, failure, and success states.             |
| PostgreSQL and Drizzle    | Generate and review versioned Drizzle migrations, then apply them to disposable Postgres. Enforce idempotency with database constraints, conditional updates and transactions. Test the actual migrations and race-sensitive behavior against Postgres.                                                                                             |
| Redis, BullMQ and ioredis | Use a Redis protocol connection for BullMQ, with TLS where required. Keep producer requests bounded and configure the worker connection for reconnection. Keep `drainDelay` in seconds and `stalledInterval` in milliseconds. Use a stable queue job ID per run, preserve delivery history in Postgres, and treat queue notifications as transient. |
| Docker Compose            | Pin Postgres 16 and Redis 7. Use service health checks. Keep integration tests isolated from hosted databases. Verify the stack and test credentials before running migrations.                                                                                                                                                                     |
| Vitest and Playwright     | Write representative acceptance cases before behavioral changes. Use Vitest for retry/signature cases and real Postgres/Redis integration checks. Use Playwright for the deterministic commit-then-timeout and replay flow. Use controllable clocks or explicit signals for test synchronization.                                                   |
| Git and GitHub Actions    | Use focused branches and commits. CI should run formatting, lint, type checking, build, unit and integration tests, and the browser smoke. Report the exact checks that ran and any blockers. Keep tokens out of logs and commits.                                                                                                                  |

## Repository conventions

- Start HookRelay in its own Git repository. Commit the project brief and agent instructions first. Keep `main` runnable and use short-lived branches such as `feat/delivery-replay`, `fix/enqueue-recovery`, and `docs/setup`.
- Use Conventional Commit messages in the form `type(scope): summary`. Write the summary in the imperative and keep each commit focused. Examples include `feat(worker): replay failed deliveries` and `test(sink): cover duplicate delivery`.
- Open a pull request for substantial changes once the GitHub remote exists. Describe the behavior change and how it was verified. Merge after applicable CI checks pass and any required independent review findings are resolved.
- Use descriptive TypeScript names, `camelCase` for variables and functions, and `PascalCase` for components and types. Follow Next.js conventions for files such as `page.tsx`, `route.ts`, and `instrumentation.ts`. Keep route handlers small and put signing, retries, and persistence in server modules. Use ESLint and Prettier consistently.
- When a functional change makes existing UI, copy or architecture diagrams inaccurate, add a short entry to the [handoff follow-up table](docs/UI-UX.md#follow-ups) and open a [GitHub Issue](https://github.com/NairiGy/hookrelay/issues) with the `ui-ux` or `documentation` label. Name the affected file or view, what changed and what is true now, the expected update, and the evidence that will verify it. The functional change can ship while visual polish or wording is tracked separately. Treat a broken user workflow as a bug.

## AI-assisted development

- When the main chat uses a strong model, have it define the plan and acceptance checks. Delegate clearly scoped routine coding to the project agent `routine_coder` (GPT-6 Luna). Give it the relevant files, expected behavior, and checks to run.
- The main agent handles ambiguous bugs, architectural decisions, and changes to signing, idempotency, queue recovery, delivery state, or retry policy. Keep trivial edits in the main chat when a handoff would take longer.
- Review the worker diff against the plan, verify the relevant checks, and resolve or report any remaining issues before the main agent gives its final review.
- Use a fresh independent reviewer for changes to signing, idempotency, queue recovery, delivery state, or retry policy. Ask for a concrete counterexample, reproduce it, and add a focused regression test when it exposes a gap.
- For the portfolio case study, preserve one real decision and its evidence. Start with the scenario where the receiver commits before the acknowledgment is lost. Record the task brief, what the agent suggested, what review changed, and the test result that verifies the final behavior.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
