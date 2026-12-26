import type { IconName } from "./console-icon";
import { terminal } from "./runs";
import type { Run } from "./runs";

type Point = readonly [number, number];
type NodeCard = {
  title: string;
  detail: string;
  caption?: string;
  icon: IconName;
  tone: "mint" | "amber" | "sky" | "cyan" | "rose";
  bounds: readonly [number, number, number, number];
};

export const diagram = { width: 1120, height: 440, cardRadius: 8 };

export const lanes = [
  { title: "01 · CLIENT EDGE", x: 20, width: 200 },
  { title: "02 · RENDER NEXT.JS SERVICE MONOLITH", x: 315, width: 520 },
  { title: "03 · DATA & BROKER", x: 915, width: 185 },
];

export const nodes = {
  browser: {
    title: "Browser Dashboard",
    detail: "Runs + Inspector",
    icon: "monitor",
    tone: "sky",
    bounds: [42, 166, 156, 108],
  },
  worker: {
    title: "BullMQ Worker",
    detail: "Sign, send & retry",
    caption: "worker_runtime:embedded",
    icon: "cog",
    tone: "amber",
    bounds: [342, 88, 220, 88],
  },
  receiver: {
    title: "Webhook Receiver",
    detail: "Verify SHA-256 signature",
    caption: "Deduplicate by event ID",
    icon: "shieldCheck",
    tone: "mint",
    bounds: [594, 88, 220, 88],
  },
  api: {
    title: "Next.js API",
    detail: "Submit, inspect, replay",
    caption: "/api/events · /api/health",
    icon: "next",
    tone: "sky",
    bounds: [342, 206, 220, 88],
  },
  sse: {
    title: "SSE Endpoint",
    detail: "/api/stream (EventSource)",
    caption: "Session updates",
    icon: "radio",
    tone: "cyan",
    bounds: [342, 318, 220, 84],
  },
  postgres: {
    title: "PostgreSQL",
    detail: "Events, runs & orders",
    caption: "UNIQUE(order_id)",
    icon: "database",
    tone: "sky",
    bounds: [932, 68, 152, 140],
  },
  redis: {
    title: "Redis Store",
    detail: "BullMQ queue + Pub/Sub",
    icon: "layers",
    tone: "rose",
    bounds: [932, 252, 152, 140],
  },
} satisfies Record<string, NodeCard>;

export type Node = keyof typeof nodes;
type Port = { node: Node; at: Point };
type EdgeLabel = {
  text: string;
  at: Point;
  step?: number;
  description?: string;
};
type Tone = "mint" | "amber" | "rose" | "cyan";

export type Wire = {
  kind: "external" | "internal" | "handoff";
  from: Port;
  to: Port;
  d: string;
  tone?: Tone;
  label?: EdgeLabel;
  branch?: true;
};

function port(
  node: Node,
  side: "left" | "right" | "bottom",
  offset: number,
): Port {
  const [x, y, width, height] = nodes[node].bounds;
  const at: Point =
    side === "bottom"
      ? [x + offset, y + height]
      : [x + (side === "right" ? width : 0), y + offset];
  return { node, at };
}

const ports = {
  browserOut: port("browser", "right", 48),
  browserIn: port("browser", "bottom", 78),
  apiIn: port("api", "left", 8),
  apiPersist: port("api", "right", 8),
  apiEnqueue: port("api", "right", 70),
  workerDispatch: port("worker", "right", 60),
  workerSend: port("worker", "right", 38),
  receiverIn: port("receiver", "left", 38),
  receiverCommit: port("receiver", "right", 38),
  receiverDuplicate: port("receiver", "right", 56),
  receiverTimeout: port("receiver", "right", 68),
  receiverReject: port("receiver", "right", 80),
  pgPersist: port("postgres", "left", 96),
  pgCommit: port("postgres", "left", 58),
  pgOut: port("postgres", "bottom", 76),
  redisDispatch: port("redis", "left", 30),
  redisEnqueue: port("redis", "left", 66),
  redisDuplicate: port("redis", "left", 78),
  redisTimeout: port("redis", "left", 89),
  redisReject: port("redis", "left", 100),
  redisSse: port("redis", "left", 116),
  sseIn: port("sse", "right", 50),
  sseOut: port("sse", "left", 50),
};

function line(from: Port, to: Port, via: Point[] = []) {
  return (
    "M" + [from.at, ...via, to.at].map((point) => point.join(" ")).join(" L")
  );
}

function external(
  from: Port,
  to: Port,
  via: Point[],
  style: { tone: Tone; label: EdgeLabel } | { tone: Tone; branch: true },
): Wire {
  return { kind: "external", from, to, d: line(from, to, via), ...style };
}

function track(from: Port, to: Port): Wire {
  return { kind: "internal", from, to, d: line(from, to) };
}

// These sides are joined by the same rounded top corners as the HTML card.
function acrossTop(from: Port, to: Port): Wire {
  const [left, top] = nodes[from.node].bounds;
  const radius = diagram.cardRadius;
  const start = from.at[0];
  const end = to.at[0];
  const direction = start === left ? 1 : -1;
  return {
    ...track(from, to),
    d:
      "M" +
      from.at.join(" ") +
      " V" +
      (top + radius) +
      " Q" +
      start +
      " " +
      top +
      " " +
      (start + direction * radius) +
      " " +
      top +
      " H" +
      (end - direction * radius) +
      " Q" +
      end +
      " " +
      top +
      " " +
      end +
      " " +
      (top + radius) +
      " V" +
      to.at[1],
  };
}

function handoff(from: Port, to: Port, via: Point[] = []): Wire {
  return { kind: "handoff", from, to, d: line(from, to, via) };
}

export const paths = {
  submit: external(ports.browserOut, ports.apiIn, [], {
    tone: "mint",
    label: {
      text: "POST /run",
      at: [270, 194],
      step: 1,
      description: "Submits to POST /api/events in HookRelay.",
    },
  }),
  persist: external(
    ports.apiPersist,
    ports.pgPersist,
    [
      [905, 214],
      [905, 164],
    ],
    { tone: "mint", label: { text: "Insert run record", at: [788, 196] } },
  ),
  enqueue: external(
    ports.apiEnqueue,
    ports.redisEnqueue,
    [
      [620, 276],
      [620, 318],
    ],
    {
      tone: "mint",
      label: { text: "Enqueue BullMQ job", at: [778, 318], step: 3 },
    },
  ),
  dispatch: external(
    ports.redisDispatch,
    ports.workerDispatch,
    [
      [638, 282],
      [638, 248],
      [578, 248],
      [578, 148],
    ],
    {
      tone: "amber",
      label: { text: "Dispatch / retry", at: [778, 282], step: 4 },
    },
  ),
  send: external(ports.workerSend, ports.receiverIn, [], {
    tone: "mint",
    label: { text: "HMAC", at: [578, 75], step: 5 },
  }),
  receipt: external(ports.receiverCommit, ports.pgCommit, [], {
    tone: "mint",
    label: { text: "Dedup & commit", at: [873, 109], step: 6 },
  }),
  sse: external(ports.redisSse, ports.sseIn, [], {
    tone: "cyan",
    label: { text: "Pub/Sub → SSE", at: [778, 368], step: 7 },
  }),
  browserPush: external(
    ports.sseOut,
    ports.browserIn,
    [
      [313, 368],
      [313, 386],
      [120, 386],
    ],
    { tone: "mint", label: { text: "SSE Telemetry", at: [218, 386], step: 8 } },
  ),

  duplicate: external(
    ports.receiverDuplicate,
    ports.redisDuplicate,
    [
      [845, 144],
      [845, 330],
    ],
    { tone: "mint", branch: true },
  ),
  retry: external(
    ports.receiverTimeout,
    ports.redisTimeout,
    [
      [865, 156],
      [865, 341],
    ],
    { tone: "amber", branch: true },
  ),
  reject: external(
    ports.receiverReject,
    ports.redisReject,
    [
      [885, 168],
      [885, 352],
    ],
    { tone: "rose", branch: true },
  ),

  apiAdmit: acrossTop(ports.apiIn, ports.apiPersist),
  apiQueue: track(ports.apiPersist, ports.apiEnqueue),
  redisDispatch: track(ports.redisEnqueue, ports.redisDispatch),
  redisRetry: track(ports.redisTimeout, ports.redisDispatch),
  redisQueueSse: track(ports.redisEnqueue, ports.redisSse),
  redisDuplicateSse: track(ports.redisDuplicate, ports.redisSse),
  redisRetrySse: track(ports.redisTimeout, ports.redisSse),
  redisRejectSse: track(ports.redisReject, ports.redisSse),
  workerSign: track(ports.workerDispatch, ports.workerSend),
  receiverCommit: acrossTop(ports.receiverIn, ports.receiverCommit),
  receiverDuplicate: acrossTop(ports.receiverIn, ports.receiverDuplicate),
  receiverTimeout: acrossTop(ports.receiverIn, ports.receiverTimeout),
  receiverReject: acrossTop(ports.receiverIn, ports.receiverReject),
  ssePublish: acrossTop(ports.sseIn, ports.sseOut),

  persistAck: handoff(ports.pgPersist, ports.apiPersist, [
    [905, 164],
    [905, 214],
  ]),
  receiptReturn: handoff(ports.pgCommit, ports.receiverCommit),
  receiptTimeout: track(ports.receiverCommit, ports.receiverTimeout),
  receiptNotify: handoff(ports.pgCommit, ports.redisSse),
  attemptNotify: handoff(ports.receiverIn, ports.redisSse),
} satisfies Record<string, Wire>;

export type Edge = keyof typeof paths;

export function trace(
  run: Run,
  waiting: boolean,
  observedUpdate: boolean,
): Edge[] {
  const automatic = run.delivery.scenario === "duplicate" && run.number === 2;
  const edges: Edge[] = automatic
    ? []
    : ["submit", "apiAdmit", "persist", "persistAck", "apiQueue"];
  const queued = waiting || run.attempts.length > 0;
  if (queued) edges.push("enqueue");
  let notify: Edge = "redisQueueSse";
  for (const [index, attempt] of run.attempts.entries()) {
    edges.push(
      index ? "redisRetry" : "redisDispatch",
      "dispatch",
      "workerSign",
      "send",
    );
    if (attempt.receipt === "created") {
      edges.push("receiverCommit", "receipt");
      notify = "receiptNotify";
    }
    if (attempt.outcome === "sending") continue;
    if (
      attempt.outcome === "timeout" ||
      index + 1 < run.attempts.length ||
      run.status === "retrying"
    ) {
      edges.push(
        ...(attempt.receipt === "created"
          ? (["receiptReturn", "receiptTimeout"] as const)
          : (["receiverTimeout"] as const)),
        "retry",
      );
      notify = "redisRetrySse";
    } else if (attempt.receipt === "duplicate") {
      edges.push("receiverDuplicate", "duplicate");
      notify = "redisDuplicateSse";
    } else if (attempt.httpStatus === 401) {
      edges.push("receiverReject", "reject");
      notify = "redisRejectSse";
    } else if (attempt.receipt !== "created") {
      notify = "attemptNotify";
    }
  }
  if (terminal(run.status) && observedUpdate && run.attempts.length) {
    edges.push(notify, "sse", "ssePublish", "browserPush");
  }
  return edges;
}
