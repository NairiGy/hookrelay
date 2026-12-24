import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { z } from "zod";

export const settings = () =>
  z
    .object({
      DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/u }),
      REDIS_URL: z.url({ protocol: /^rediss?$/u }),
      APP_ORIGIN: z
        .url({ protocol: /^https?$/u })
        .transform((value) => new URL(value).origin),
      WEBHOOK_SECRET: z.string().min(24),
      QUEUE_PREFIX: z
        .string()
        .regex(/^[\w-]+$/u)
        .default("hookrelay"),
    })
    .parse(process.env);

export function openDatabase(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 8,
    connectionTimeoutMillis: 3500,
    query_timeout: 4500,
  });
  return { db: drizzle(pool), close: () => pool.end() };
}
export type Database = ReturnType<typeof openDatabase>["db"];
