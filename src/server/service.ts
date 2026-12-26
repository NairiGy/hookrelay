import { DelayedError, Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { sql } from "drizzle-orm";
import { openDatabase, settings } from "./db";
import { claim, finish, pending } from "./store";
import type { AttemptResult } from "./store";
import { ATTEMPT_TIMEOUT, retryDecision, sign } from "./policy";

interface DeliveryJob {
  id: string;
  run: number;
  sessionId: string;
}
type Settings = ReturnType<typeof settings>;

export function jobId(id: string, run: number) {
  return id + "-run-" + run;
}

export function makeService(config: Settings, send: typeof fetch = fetch) {
  const database = openDatabase(config.DATABASE_URL);
  const { db } = database;
  const fast = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 1,
    commandTimeout: 1600,
    enableOfflineQueue: false,
  });
  const receiver = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1 });
  const durable = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const channel = config.QUEUE_PREFIX + ".changes";
  const listeners = new Map<string, Set<(runId?: string) => void>>();
  const reportError = (error: Error) =>
    console.error("HookRelay background operation:", error.message);
  for (const connection of [fast, receiver, durable])
    connection.on("error", reportError);
  const queue = new Queue<DeliveryJob>("deliveries", {
    connection: fast,
    prefix: config.QUEUE_PREFIX,
  });

  function notify(sessionId: string, runId?: string): void {
    void fast
      .publish(channel, sessionId + (runId ? "|" + runId : ""))
      .catch(reportError);
  }

  receiver.on("message", (_, message: string) => {
    const [sessionId, runId] = message.split("|");
    if (sessionId)
      for (const listener of listeners.get(sessionId) ?? []) listener(runId);
  });
  receiver.on("ready", () => {
    void receiver
      .subscribe(channel)
      .then(() => {
        for (const callbacks of listeners.values())
          for (const listener of callbacks) listener();
      })
      .catch(reportError);
  });

  async function enqueue({ id, run, sessionId }: DeliveryJob) {
    await queue.add(
      "deliver",
      { id, run, sessionId },
      {
        jobId: jobId(id, run),
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }
  async function enqueueBurst(batch: (DeliveryJob & { availableAt: Date })[]) {
    await queue.addBulk(
      batch.map(({ id, run, sessionId, availableAt }) => ({
        name: "deliver",
        data: { id, run, sessionId },
        opts: {
          jobId: jobId(id, run),
          delay: Math.max(0, availableAt.getTime() - Date.now()),
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
  }
  async function observeWaiting(deliveries: { id: string; run: number }[]) {
    try {
      const ids = deliveries.map(({ id, run }) => jobId(id, run));
      if (!ids.length) return { waiting: 0, runIds: [] };
      const pipeline = fast.pipeline();
      for (const id of ids) {
        pipeline.lpos(queue.toKey("wait"), id);
        pipeline.zscore(queue.toKey("delayed"), id);
      }
      const states = await pipeline.exec();
      if (!states || states.some(([error]) => error)) return null;
      const runIds = ids.filter(
        (_, index) =>
          typeof states[2 * index]?.[1] === "number" ||
          typeof states[2 * index + 1]?.[1] === "string",
      );
      return { waiting: runIds.length, runIds };
    } catch {
      return null;
    }
  }
  async function recover() {
    for (const row of await pending(db)) {
      await enqueue(row);
      notify(row.sessionId, jobId(row.id, row.run));
    }
  }

  const worker = new Worker<DeliveryJob>(
    "deliveries",
    async (job, token) => {
      const { id, run, sessionId } = job.data;
      const move = async (when: number): Promise<never> => {
        if (!token) throw new Error("Missing worker lock token");
        await job.moveToDelayed(when, token);
        throw new DelayedError();
      };
      const plan = await claim(db, id, run, (eventId, body) =>
        sign(
          config.WEBHOOK_SECRET,
          eventId,
          Math.floor(Date.now() / 1000),
          body,
        ),
      );
      if (plan.type === "later") return move(plan.at);
      const runId = jobId(id, run);
      notify(sessionId, runId);
      if (plan.type === "done") return;
      plan.signed.set("x-hookrelay-attempt", plan.attempt.id);
      if (plan.scenario === "invalid-hmac") {
        const valid = plan.signed.get("x-webhook-signature") ?? "";
        plan.signed.set(
          "x-webhook-signature",
          valid.slice(0, -1) + (valid.endsWith("0") ? "1" : "0"),
        );
      }

      const signal = AbortSignal.timeout(ATTEMPT_TIMEOUT);
      let result: AttemptResult;
      let retryAfter: string | null = null;
      try {
        const response = await send(new URL("/api/sink", config.APP_ORIGIN), {
          method: "POST",
          headers: plan.signed,
          body: plan.body,
          signal,
          redirect: "manual",
          cache: "no-store",
        });
        const reply = (await response.text()).slice(0, 250);
        retryAfter = response.headers.get("retry-after");
        result = {
          outcome: response.ok ? "delivered" : "http",
          httpStatus: response.status,
          detail: "HTTP " + response.status + (reply ? " · " + reply : ""),
        };
      } catch {
        result = signal.aborted
          ? {
              outcome: "timeout",
              httpStatus: null,
              detail: "No acknowledgment within 5 seconds",
            }
          : {
              outcome: "network",
              httpStatus: null,
              detail: "Could not reach the built-in receiver",
            };
      }
      const retry =
        result.outcome === "delivered"
          ? null
          : retryDecision(
              result.httpStatus,
              retryAfter,
              plan.attempt.number,
              plan.budget,
            );
      const next = await finish(
        db,
        id,
        run,
        plan.attempt.id,
        result,
        retry,
        plan.scenario === "duplicate",
      );
      notify(sessionId, runId);
      if (typeof next?.at === "number") return move(next.at);
      if (typeof next?.nextRun === "number") {
        await enqueue({ id, run: next.nextRun, sessionId });
        notify(sessionId, jobId(id, next.nextRun));
      }
    },
    {
      connection: durable,
      prefix: config.QUEUE_PREFIX,
      concurrency: 4,
      drainDelay: 10,
      stalledInterval: 30000,
    },
  );

  let reconciling = false;
  function reconcile() {
    if (reconciling) return;
    reconciling = true;
    void recover()
      .catch(reportError)
      .finally(() => {
        reconciling = false;
      });
  }
  worker.on("error", reportError);
  worker.on("ready", reconcile);
  fast.on("ready", reconcile);
  const timer = setInterval(reconcile, 8000);
  timer.unref();
  let closing: Promise<void> | undefined;
  return {
    db,
    config,
    enqueue,
    enqueueBurst,
    observeWaiting,
    recover,
    notify,
    subscribe(sessionId: string, listener: (runId?: string) => void) {
      const callbacks = listeners.get(sessionId) ?? new Set();
      callbacks.add(listener);
      listeners.set(sessionId, callbacks);
      return () => {
        callbacks.delete(listener);
        if (!callbacks.size) listeners.delete(sessionId);
      };
    },
    async healthy() {
      if (
        fast.status !== "ready" ||
        !worker.isRunning() ||
        durable.status !== "ready" ||
        closing
      )
        return false;
      try {
        await Promise.all([db.execute(sql`select 1`), fast.ping()]);
        return true;
      } catch {
        return false;
      }
    },
    close() {
      closing ??= (async () => {
        clearInterval(timer);
        try {
          await worker.close();
        } finally {
          try {
            await queue.close();
          } finally {
            for (const connection of [fast, receiver, durable])
              connection.disconnect();
            await database.close();
          }
        }
      })();
      return closing;
    },
  };
}

const globalService = globalThis as typeof globalThis & {
  hookRelay?: ReturnType<typeof makeService>;
};

export function service() {
  if (globalService.hookRelay) return globalService.hookRelay;
  const running = makeService(settings());
  globalService.hookRelay = running;
  const stop = (code: number) => {
    void running
      .close()
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        if (process.env.NEXT_MANUAL_SIG_HANDLE === "1") process.exit(code);
      });
  };
  process.once("SIGTERM", () => stop(143));
  process.once("SIGINT", () => stop(130));
  return running;
}
