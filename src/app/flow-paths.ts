import { terminal } from "./runs";
import type { Run } from "./runs";

type Point = readonly [number, number];
const browser = [69, 115] as const;
const api = [221, 115] as const;
const pg = [373, 115] as const;
const redis = [525, 115] as const;
const worker = [677, 115] as const;
const sink = [839, 115] as const;
const sse = [305, 224] as const;

export const nodes = [
  { center: browser, title: "Browser", sub: "Run console" },
  { center: api, title: "Next.js API", sub: "Admission / replay" },
  { center: pg, title: "PostgreSQL", sub: "Durable state" },
  { center: redis, title: "Redis", sub: "BullMQ queue" },
  { center: worker, title: "BullMQ worker", sub: "Sign / send" },
  { center: sink, title: "Receiver", sub: "Verify / deduplicate" },
  { center: sse, title: "SSE endpoint", sub: "Session stream" },
];

// Paths include the in-node portions so adjacent steps share the exact same port.
const line = (from: Point, to: Point) =>
  "M" + from.join(" ") + " h55 H" + (to[0] - 55) + " H" + to[0];
export const paths = {
  submit: { d: line(browser, api), label: "Submit", at: [145, 132] },
  persist: { d: line(api, pg), label: "Commit", at: [297, 132] },
  persistAck: {
    d: "M373 115 V145 Q373 153 365 153 H229 Q221 153 221 145 V115",
    label: "Durable ack",
    at: [292, 147],
  },
  enqueue: {
    d: "M221 115 V168 Q221 176 229 176 H517 Q525 176 525 168 V115",
    label: "Enqueue",
    at: [293, 170],
  },
  dispatch: { d: line(redis, worker), label: "Dispatch", at: [600, 132] },
  send: { d: line(worker, sink), label: "HTTPS", at: [758, 132] },
  receipt: {
    d: "M839 115 V59 Q839 49 829 49 H383 Q373 49 373 59 V115",
    label: "Order saved",
    at: [600, 41],
  },
  duplicate: {
    d: "M839 115 V35 Q839 25 829 25 H383 Q373 25 373 35 V115",
    label: "Existing order reused",
    at: [600, 16],
  },
  receiptAck: {
    d: "M373 115 V71 Q373 63 381 63 H831 Q839 63 839 71 V115",
    label: "",
    at: [600, 62],
  },
  journal: {
    d: "M677 115 V182 Q677 190 669 190 H381 Q373 190 373 182 V115",
    label: "Record attempt",
    at: [447, 185],
  },
  record: {
    d: "M373 115 V195 Q373 203 381 203 H669 Q677 203 677 195 V115",
    label: "",
    at: [480, 201],
  },
  spawnRun: {
    d: "M677 115 V182 Q677 190 669 190 H381 Q373 190 373 182 V115",
    label: "",
    at: [447, 185],
  },
  spawnEnqueue: {
    d: "M677 115 V226 Q677 234 669 234 H533 Q525 234 525 226 V115",
    label: "Next run",
    at: [598, 227],
  },
  reject: {
    d: "M839 115 V163 Q839 173 829 173 H687 Q677 173 677 163 V115",
    label: "401 rejected",
    at: [755, 166],
  },
  reply: {
    d: "M839 115 V153 Q839 163 829 163 H687 Q677 163 677 153 V115",
    label: "HTTP result",
    at: [754, 155],
  },
  timeout: {
    d: "M677 115 C737 151 722 204 677 115",
    label: "Timeout",
    at: [725, 194],
  },
  timeoutReturn: {
    d: "M839 115 V185 Q839 193 831 193 H685 Q677 193 677 185 V115",
    label: "Sender timeout",
    at: [782, 185],
  },
  retry: {
    d: "M677 115 V204 Q677 214 667 214 H535 Q525 214 525 204 V115",
    label: "Retry scheduled",
    at: [591, 206],
  },
  publish: {
    d: "M677 115 V235 Q677 245 667 245 H535 Q525 245 525 235 V115",
    label: "Publish",
    at: [594, 237],
  },
  sse: {
    d: "M525 115 V259 Q525 269 515 269 H315 Q305 269 305 259 V224",
    label: "Redis Pub/Sub",
    at: [412, 261],
  },
  browserPush: {
    d: "M305 224 H79 Q69 224 69 214 V115",
    label: "Live update",
    at: [177, 215],
  },
};

export type Edge = keyof typeof paths;

export function trace(
  run: Run,
  waiting: boolean,
  observedUpdate: boolean,
): Edge[] {
  const automatic = run.delivery.scenario === "duplicate" && run.number === 2;
  const edges: Edge[] = automatic
    ? ["spawnRun", "record"]
    : ["submit", "persist", "persistAck"];
  if (waiting || run.attempts.length)
    edges.push(automatic ? "spawnEnqueue" : "enqueue");
  for (const [index, attempt] of run.attempts.entries()) {
    if (index) edges.push("retry");
    edges.push("dispatch");
    if (attempt.receipt || attempt.httpStatus !== null) {
      edges.push("send");
      if (attempt.receipt) {
        edges.push(
          attempt.receipt === "created" ? "receipt" : "duplicate",
          "receiptAck",
        );
        if (attempt.outcome !== "sending")
          edges.push(attempt.outcome === "timeout" ? "timeoutReturn" : "reply");
      } else {
        edges.push(attempt.httpStatus === 401 ? "reject" : "reply");
      }
    }
    if (attempt.outcome === "timeout" && !attempt.receipt)
      edges.push("timeout");
    if (attempt.outcome !== "sending") edges.push("journal", "record");
  }
  if (run.status === "retrying") edges.push("retry");
  if (terminal(run.status) && observedUpdate && run.attempts.length)
    edges.push("publish", "sse", "browserPush");
  return edges;
}
