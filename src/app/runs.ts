import type { snapshot } from "../server/store";

type DurableSnapshot = Awaited<ReturnType<typeof snapshot>>;
export type Snapshot = DurableSnapshot & {
  queue: { waiting: number; runIds: string[] } | null;
};
export type Delivery = Snapshot["deliveries"][number];
export type Scenario = Delivery["scenario"];

export const scenarioLabel: Record<Scenario, string> = {
  normal: "Successful Delivery",
  duplicate: "Duplicate Delivery",
  "retry-timeout": "Timeout + Retry",
  "invalid-hmac": "Invalid Signature",
  burst: "Burst",
  "lost-ack": "Lost Response",
};

export const statusLabel: Record<Delivery["status"], string> = {
  queued: "Queued",
  sending: "Sending",
  retrying: "Retry scheduled",
  failed: "Failed",
  delivered: "Delivered",
};

export const attemptLabel: Record<
  Delivery["attempts"][number]["outcome"],
  string
> = {
  sending: "Sending",
  delivered: "Acknowledged",
  timeout: "Timeout",
  network: "Network error",
  http: "HTTP error",
  interrupted: "Interrupted",
};

export interface Run {
  id: string;
  number: number;
  delivery: Delivery;
  attempts: Delivery["attempts"];
  status: Delivery["status"];
  reason: string | null;
  time: number;
}

export const terminal = (status: Run["status"]) =>
  status === "failed" || status === "delivered";

export function outcome(run: Run) {
  return run.status === "delivered" &&
    run.attempts.some(({ receipt }) => receipt === "duplicate")
    ? "Deduplicated"
    : statusLabel[run.status];
}

export function runsOf(state: Snapshot): Run[] {
  return state.deliveries
    .flatMap((delivery) =>
      Array.from({ length: delivery.run }, (_, index): Run => {
        const number = index + 1;
        const attempts = delivery.attempts.filter(({ run }) => run === number);
        const failure = delivery.failures.find(({ run }) => run === number);
        const current = number === delivery.run;
        return {
          id: delivery.id + "-run-" + number,
          number,
          delivery,
          attempts,
          status: current ? delivery.status : failure ? "failed" : "delivered",
          reason: current ? delivery.reason : (failure?.reason ?? null),
          time: Date.parse(
            String(
              number === 1
                ? delivery.createdAt
                : (attempts[0]?.startedAt ?? delivery.availableAt),
            ),
          ),
        };
      }),
    )
    .sort((a, b) => b.time - a.time || b.id.localeCompare(a.id));
}

export function runLabel(run: Run) {
  return run.delivery.id.slice(0, 7) + " / " + run.number;
}

export function clock(value: number | Date) {
  return new Date(
    typeof value === "number" ? value : String(value),
  ).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
