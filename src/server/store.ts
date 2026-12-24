import { and, count, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "./db";
import { attempts, deliveries, events, orders } from "./schema";
import { orderEvent } from "./event";
import type { z } from "zod";

export class Conflict extends Error {}
export class Limit extends Error {}
export const SEND_LIMIT = 30;

export async function accept(
  db: Database,
  sessionId: string,
  key: string,
  input: z.infer<typeof orderEvent>,
  scenario: "normal" | "lost-ack",
) {
  const payload = JSON.stringify(input);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
    const [existing] = await tx
      .select()
      .from(events)
      .where(
        and(eq(events.sessionId, sessionId), eq(events.idempotencyKey, key)),
      );
    if (existing) {
      if (existing.payload !== payload || existing.scenario !== scenario)
        throw new Conflict(
          "Idempotency key already used with a different event",
        );
      const [delivery] = await tx
        .select()
        .from(deliveries)
        .where(eq(deliveries.eventId, existing.id));
      if (!delivery) throw new Error("Persisted event is missing its delivery");
      return delivery;
    }
    const [total] = await tx
      .select({ count: count() })
      .from(events)
      .where(eq(events.sessionId, sessionId));
    if ((total?.count ?? 0) >= 8)
      throw new Limit("This demo session has reached its event limit");
    const [event] = await tx
      .insert(events)
      .values({ sessionId, idempotencyKey: key, payload, scenario })
      .returning();
    if (!event) throw new Error("Event insert did not return a row");
    const [delivery] = await tx
      .insert(deliveries)
      .values({ sessionId, eventId: event.id })
      .returning();
    if (!delivery) throw new Error("Delivery insert did not return a row");
    return delivery;
  });
}

export async function replay(db: Database, sessionId: string, id: string) {
  const [delivery] = await db
    .update(deliveries)
    .set({
      run: sql`${deliveries.run} + 1`,
      availableAt: new Date(),
      status: "queued",
      leaseUntil: null,
      reason: null,
    })
    .where(
      and(
        eq(deliveries.id, id),
        eq(deliveries.sessionId, sessionId),
        eq(deliveries.status, "failed"),
        lte(deliveries.run, 4),
      ),
    )
    .returning();
  return delivery;
}

export async function pending(db: Database) {
  const now = new Date();
  return db
    .select({
      id: deliveries.id,
      run: deliveries.run,
      sessionId: deliveries.sessionId,
    })
    .from(deliveries)
    .where(
      or(
        and(
          inArray(deliveries.status, ["queued", "retrying"]),
          lte(deliveries.availableAt, now),
        ),
        and(eq(deliveries.status, "sending"), lte(deliveries.leaseUntil, now)),
      ),
    )
    .orderBy(deliveries.availableAt, deliveries.id)
    .limit(30);
}

export async function snapshot(db: Database, sessionId: string) {
  return db.transaction(
    async (tx) => {
      const rows = await tx
        .select({
          delivery: {
            id: deliveries.id,
            eventId: deliveries.eventId,
            run: deliveries.run,
            status: deliveries.status,
            reason: deliveries.reason,
            failures: deliveries.failures,
            availableAt: deliveries.availableAt,
            createdAt: deliveries.createdAt,
          },
          scenario: events.scenario,
        })
        .from(deliveries)
        .innerJoin(events, eq(events.id, deliveries.eventId))
        .where(eq(deliveries.sessionId, sessionId))
        .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
        .limit(20);
      const ids = rows.map(({ delivery }) => delivery.id);
      const history = ids.length
        ? await tx
            .select()
            .from(attempts)
            .where(inArray(attempts.deliveryId, ids))
            .orderBy(attempts.run, attempts.number)
        : [];
      const received = await tx
        .select({
          id: orders.id,
          eventId: orders.eventId,
          sku: orders.sku,
          quantity: orders.quantity,
        })
        .from(orders)
        .innerJoin(events, eq(events.id, orders.eventId))
        .where(eq(events.sessionId, sessionId))
        .orderBy(desc(orders.createdAt));
      return {
        deliveries: rows.map(({ delivery, scenario }) => ({
          ...delivery,
          scenario,
          attempts: history.filter(
            (attempt) => attempt.deliveryId === delivery.id,
          ),
        })),
        orders: received,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function receive(db: Database, eventId: string, raw: string) {
  return db.transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!event || event.payload !== raw) return null;
    const value: unknown = JSON.parse(raw);
    const { order } = orderEvent.parse(value);
    const [created] = await tx
      .insert(orders)
      .values({ eventId, ...order })
      .onConflictDoNothing({ target: orders.eventId })
      .returning();
    if (created)
      return {
        order: created,
        sessionId: event.sessionId,
        duplicate: false,
        delay: event.scenario === "lost-ack",
      };
    const [existing] = await tx
      .select()
      .from(orders)
      .where(eq(orders.eventId, eventId));
    if (!existing) throw new Error("Conflicting order was not found");
    return {
      order: existing,
      sessionId: event.sessionId,
      duplicate: true,
      delay: false,
    };
  });
}

export async function claim(
  db: Database,
  id: string,
  run: number,
  headers: (eventId: string, body: string) => Headers,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.id, id), eq(deliveries.run, run)))
      .for("update");
    if (!row || row.status === "failed" || row.status === "delivered")
      return { type: "done" } as const;
    const now = new Date();
    const available =
      row.status === "sending" ? row.leaseUntil : row.availableAt;
    if (available && available > now)
      return { type: "later", at: available.getTime() } as const;
    if (row.status === "sending") {
      await tx
        .update(attempts)
        .set({
          outcome: "interrupted",
          finishedAt: now,
          detail: "Worker stopped before recording the result",
        })
        .where(
          and(
            eq(attempts.deliveryId, id),
            eq(attempts.run, run),
            eq(attempts.outcome, "sending"),
          ),
        );
    }
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, row.eventId));
    if (!event) throw new Error("Delivery is missing its event");
    const budget = event.scenario === "lost-ack" && run === 1 ? 1 : 5;
    const [previous] = await tx
      .select({ count: count() })
      .from(attempts)
      .where(and(eq(attempts.deliveryId, id), eq(attempts.run, run)));
    const number = (previous?.count ?? 0) + 1;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${row.sessionId}))`,
    );
    const [visitor] = await tx
      .select({ count: count() })
      .from(attempts)
      .innerJoin(deliveries, eq(deliveries.id, attempts.deliveryId))
      .where(eq(deliveries.sessionId, row.sessionId));
    if (number > budget || (visitor?.count ?? 0) >= SEND_LIMIT) {
      const reason =
        number > budget
          ? "Send budget exhausted after worker interruption"
          : "Demo session send limit reached";
      await tx
        .update(deliveries)
        .set({
          status: "failed",
          leaseUntil: null,
          reason,
          failures: [...row.failures, { run, reason }],
        })
        .where(eq(deliveries.id, id));
      return { type: "done" } as const;
    }
    const signed = headers(event.id, event.payload);
    const [attempt] = await tx
      .insert(attempts)
      .values({
        deliveryId: id,
        run,
        number,
        headers: {
          "x-webhook-id": event.id,
          "x-webhook-timestamp": signed.get("x-webhook-timestamp") ?? "",
          "x-webhook-signature": "[redacted]",
        },
      })
      .returning();
    if (!attempt) throw new Error("Attempt insert did not return a row");
    await tx
      .update(deliveries)
      .set({ status: "sending", leaseUntil: new Date(Date.now() + 15000) })
      .where(eq(deliveries.id, id));
    return {
      type: "send",
      attempt,
      budget,
      body: event.payload,
      signed,
    } as const;
  });
}

export interface AttemptResult {
  outcome: "delivered" | "timeout" | "network" | "http";
  httpStatus: number | null;
  detail: string;
}

export async function finish(
  db: Database,
  id: string,
  run: number,
  attemptId: string,
  result: AttemptResult,
  retryIn: number | null,
) {
  return db.transaction(async (tx) => {
    const [delivery] = await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.id, id), eq(deliveries.run, run)))
      .for("update");
    if (delivery?.status !== "sending") return null;
    const [completed] = await tx
      .update(attempts)
      .set({ ...result, finishedAt: new Date() })
      .where(and(eq(attempts.id, attemptId), eq(attempts.outcome, "sending")))
      .returning({ id: attempts.id });
    if (!completed) return null;
    const next = new Date(Date.now() + (retryIn ?? 0));
    const status =
      result.outcome === "delivered"
        ? "delivered"
        : retryIn === null
          ? "failed"
          : "retrying";
    await tx
      .update(deliveries)
      .set({
        status,
        failures:
          status === "failed"
            ? [...delivery.failures, { run, reason: result.detail }]
            : delivery.failures,
        availableAt: next,
        leaseUntil: null,
        reason: result.outcome === "delivered" ? null : result.detail,
      })
      .where(eq(deliveries.id, id));
    return retryIn === null ? null : next.getTime();
  });
}
