# HookRelay agent instructions

Read [SPEC.md](SPEC.md) before changing code. Use its acceptance cases as the source of truth. Keep changes scoped to the current task and verify through the real entry points.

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

## AI-assisted development

- Delegate substantial implementation to a separate agent when available. Give it the scope, acceptance cases, and relevant code. Keep routine documentation edits lightweight.
- Use a fresh independent reviewer for changes to signing, idempotency, queue recovery, delivery state, or retry policy. Ask for a concrete counterexample, reproduce it, and add a focused regression test when it exposes a gap.
- For the portfolio case study, preserve one real decision and its evidence. Start with the scenario where the receiver commits before the acknowledgment is lost. Record the task brief, what the agent suggested, what review changed, and the test result that verifies the final behavior.
