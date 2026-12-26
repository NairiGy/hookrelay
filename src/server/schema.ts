import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { demoScenarios } from "./event";

const time = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

export const eventSlotBuckets = pgTable("event_slot_buckets", {
  sessionId: uuid("session_id").primaryKey(),
  slots: integer("slots").notNull(),
  nextRefillAt: time("next_refill_at").notNull(),
});

export const events = pgTable(
  "events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payload: text("payload").notNull(),
    scenario: text("scenario", { enum: demoScenarios }).notNull(),
    burstIndex: integer("burst_index"),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (table) => [unique().on(table.sessionId, table.idempotencyKey)],
);

export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .unique()
      .references(() => events.id),
    sessionId: uuid("session_id").notNull(),
    run: integer("run").default(1).notNull(),
    status: text("status", {
      enum: ["queued", "sending", "retrying", "failed", "delivered"],
    })
      .default("queued")
      .notNull(),
    availableAt: time("available_at").defaultNow().notNull(),
    leaseUntil: time("lease_until"),
    reason: text("reason"),
    failures: jsonb("failures")
      .$type<{ run: number; reason: string }[]>()
      .default([])
      .notNull(),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (table) => [
    index().on(table.status, table.availableAt),
    index().on(table.status, table.leaseUntil),
    index().on(table.sessionId, table.createdAt),
  ],
);

export const attempts = pgTable(
  "delivery_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id),
    run: integer("run").notNull(),
    number: integer("number").notNull(),
    startedAt: time("started_at").defaultNow().notNull(),
    finishedAt: time("finished_at"),
    outcome: text("outcome", {
      enum: [
        "sending",
        "delivered",
        "timeout",
        "network",
        "http",
        "interrupted",
      ],
    })
      .default("sending")
      .notNull(),
    httpStatus: integer("http_status"),
    detail: text("detail"),
    receipt: text("receipt", { enum: ["created", "duplicate"] }),
    headers: jsonb("headers").$type<Record<string, string>>().notNull(),
  },
  (table) => [unique().on(table.deliveryId, table.run, table.number)],
);

export const orders = pgTable("demo_orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  sku: text("sku").notNull(),
  quantity: integer("quantity").notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
});
