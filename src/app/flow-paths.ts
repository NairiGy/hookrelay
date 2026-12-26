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
    bounds: [342, 88, 194, 88],
  },
  receiver: {
    title: "Webhook Receiver",
    detail: "Verify HMAC-SHA256",
    caption: "Deduplicate by event ID",
    icon: "shieldCheck",
    tone: "mint",
    bounds: [620, 88, 194, 88],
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
    caption: "UNIQUE(event_id)",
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
type Tone = "mint" | "amber" | "rose" | "cyan" | "violet";

export type Wire = {
  kind: "external" | "internal";
  from: Port;
  to: Port;
  d: string;
  tone?: Tone;
  label?: EdgeLabel;
  branch?: true;
  dotted?: true;
  arrow?: false;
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
  apiStored: port("api", "right", 26),
  apiEnqueue: port("api", "right", 70),
  workerDispatch: port("worker", "right", 60),
  workerSend: port("worker", "right", 38),
  workerResult: port("worker", "right", 81),
  receiverIn: port("receiver", "left", 38),
  receiverResult: port("receiver", "left", 76),
  receiverCommit: port("receiver", "right", 38),
  receiverDuplicate: port("receiver", "right", 56),
  receiverNotify: port("receiver", "right", 62),
  pgPersist: port("postgres", "left", 96),
  pgCommit: port("postgres", "left", 58),
  pgDuplicate: port("postgres", "left", 76),
  notificationJoin: { node: "redis", at: [900, 190] } satisfies Port,
  redisNotify: port("redis", "left", 14),
  redisDispatch: port("redis", "left", 30),
  redisEnqueue: port("redis", "left", 66),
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
  style: Pick<Wire, "label" | "branch" | "dotted" | "arrow"> & { tone: Tone },
): Wire {
  return { kind: "external", from, to, d: line(from, to, via), ...style };
}

function track(from: Port, to: Port): Wire {
  return { kind: "internal", from, to, d: line(from, to) };
}

// Cross between sides along the card border to leave its text clear.
function acrossBorder(
  from: Port,
  to: Port,
  side: "top" | "bottom" = "top",
): Wire {
  const [left, top, , height] = nodes[from.node].bounds;
  const radius = diagram.cardRadius;
  const border = side === "top" ? top : top + height;
  const corner = border + (side === "top" ? radius : -radius);
  const start = from.at[0];
  const end = to.at[0];
  const direction = start === left ? 1 : -1;
  return {
    ...track(from, to),
    d:
      "M" +
      from.at.join(" ") +
      " V" +
      corner +
      " Q" +
      start +
      " " +
      border +
      " " +
      (start + direction * radius) +
      " " +
      border +
      " H" +
      (end - direction * radius) +
      " Q" +
      end +
      " " +
      border +
      " " +
      end +
      " " +
      corner +
      " V" +
      to.at[1],
  };
}

export const paths = {
  submit: external(ports.browserOut, ports.apiIn, [], {
    tone: "mint",
    label: {
      text: "POST /api/events",
      at: [270, 194],
      step: 1,
    },
  }),
  persist: external(
    ports.apiPersist,
    ports.pgPersist,
    [
      [905, 214],
      [905, 164],
    ],
    { tone: "mint", label: { text: "Store event + run", at: [788, 214] } },
  ),
  persistAck: external(
    ports.pgPersist,
    ports.apiStored,
    [
      [932, 192],
      [916, 192],
      [916, 232],
    ],
    { tone: "cyan", label: { text: "Run stored", at: [788, 232], step: 2 } },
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
    label: {
      text: "HMAC",
      at: [
        (ports.workerSend.at[0] + ports.receiverIn.at[0]) / 2,
        ports.workerSend.at[1],
      ],
      step: 5,
    },
  }),
  receipt: external(ports.receiverCommit, ports.pgCommit, [], {
    tone: "mint",
    label: {
      text: "Dedup & commit",
      at: [873, 109],
      step: 6,
      description:
        "The receiver uses PostgreSQL to write or reuse the order by event ID.",
    },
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
    {
      tone: "mint",
      label: {
        text: "SSE refresh",
        at: [218, 386],
        step: 8,
        description:
          "SSE sends a run ID. The browser then fetches GET /api/deliveries.",
      },
    },
  ),

  duplicate: external(ports.receiverDuplicate, ports.pgDuplicate, [], {
    tone: "violet",
    branch: true,
  }),
  duplicateReturn: external(
    ports.pgDuplicate,
    ports.receiverNotify,
    [
      [932, 155],
      [814, 155],
    ],
    {
      tone: "violet",
      branch: true,
    },
  ),
  retry: external(
    ports.receiverResult,
    ports.workerResult,
    [
      [604, 164],
      [598, 169],
    ],
    {
      tone: "amber",
      branch: true,
      dotted: true,
    },
  ),
  reject: external(
    ports.receiverResult,
    ports.workerResult,
    [
      [612, 164],
      [606, 169],
    ],
    {
      tone: "rose",
      branch: true,
    },
  ),
  response: external(ports.receiverResult, ports.workerResult, [], {
    tone: "cyan",
    branch: true,
  }),
  receiverNotify: external(
    ports.receiverNotify,
    ports.notificationJoin,
    [[900, 150]],
    {
      tone: "cyan",
      dotted: true,
      arrow: false,
    },
  ),
  notifyRedis: external(
    ports.notificationJoin,
    ports.redisNotify,
    [[900, 266]],
    {
      tone: "cyan",
      dotted: true,
    },
  ),
  workerNotify: external(
    ports.workerResult,
    ports.notificationJoin,
    [
      [547, 169],
      [547, 190],
    ],
    {
      tone: "cyan",
      dotted: true,
      arrow: false,
      label: {
        text: "Worker publishes",
        at: [706, 190],
        description:
          "After saving the attempt result, the worker publishes a status update to Redis.",
      },
    },
  ),

  apiAdmit: acrossBorder(ports.apiIn, ports.apiPersist),
  apiQueue: track(ports.apiStored, ports.apiEnqueue),
  redisDispatch: track(ports.redisEnqueue, ports.redisDispatch),
  redisRetry: track(ports.redisNotify, ports.redisDispatch),
  redisNotifySse: track(ports.redisNotify, ports.redisSse),
  redisQueueSse: track(ports.redisEnqueue, ports.redisSse),
  workerSign: track(ports.workerDispatch, ports.workerSend),
  receiverCommit: acrossBorder(ports.receiverIn, ports.receiverCommit),
  receiverDuplicate: acrossBorder(ports.receiverIn, ports.receiverDuplicate),
  receiverResult: track(ports.receiverIn, ports.receiverResult),
  ssePublish: acrossBorder(ports.sseIn, ports.sseOut),

  receiptReturn: external(
    ports.pgCommit,
    ports.receiverNotify,
    [
      [932, 135],
      [814, 135],
    ],
    {
      tone: "cyan",
    },
  ),
  receiverAcknowledgment: acrossBorder(
    ports.receiverNotify,
    ports.receiverResult,
    "bottom",
  ),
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
  if (queued && !automatic) edges.push("enqueue");
  let notify: Edge[] = ["redisQueueSse"];
  for (const [index, attempt] of run.attempts.entries()) {
    edges.push(
      index ? "redisRetry" : "redisDispatch",
      "dispatch",
      "workerSign",
      "send",
    );
    const hasReceipt =
      attempt.receipt === "created" || attempt.receipt === "duplicate";
    if (attempt.receipt === "created")
      edges.push("receiverCommit", "receipt", "receiptReturn");
    else if (attempt.receipt === "duplicate")
      edges.push("receiverDuplicate", "duplicate", "duplicateReturn");
    if (attempt.outcome === "sending") continue;
    if (
      attempt.outcome === "timeout" ||
      index + 1 < run.attempts.length ||
      run.status === "retrying"
    ) {
      edges.push(
        hasReceipt ? "receiverAcknowledgment" : "receiverResult",
        "retry",
        "workerNotify",
        "notifyRedis",
      );
      notify = ["redisNotifySse"];
    } else if (hasReceipt) {
      notify = ["receiverNotify", "notifyRedis", "redisNotifySse"];
    } else {
      edges.push(
        "receiverResult",
        attempt.httpStatus === 401 ? "reject" : "response",
      );
      notify = ["workerNotify", "notifyRedis", "redisNotifySse"];
    }
  }
  if (terminal(run.status) && observedUpdate && run.attempts.length) {
    edges.push(...notify, "sse", "ssePublish", "browserPush");
  }
  return edges;
}
