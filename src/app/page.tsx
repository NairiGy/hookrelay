"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { BURST_EVENT_SLOTS } from "../burst";
import {
  EVENT_SLOT_CAPACITY,
  fullEventSlotBucket,
  refillEventSlots,
  type EventSlotAvailability,
} from "../event-slots";
import ArchitectureFlow from "./architecture-flow";
import { trace } from "./flow-paths";
import { Icon, type IconName } from "./console-icon";
import {
  attemptLabel,
  clock,
  outcome,
  runLabel,
  runsOf,
  scenarioLabel,
  terminal,
} from "./runs";
import type { Run, Scenario, Snapshot } from "./runs";

type ReplayAction = "replay-original" | "replay-new";
type Action = Scenario | ReplayAction;
type Filter = "all" | "active" | "failed" | "finished";
type Tab = "attempts" | "payload" | "headers";

const blank: Snapshot = {
  summary: { attempts: 0, duplicates: 0 },
  deliveries: [],
  orders: [],
  queue: null,
  eventSlots: { slots: EVENT_SLOT_CAPACITY, nextRefillInMs: null },
};
const scenarioActions: {
  kind: Scenario;
  tone: string;
  icon: IconName;
}[] = [
  { kind: "lost-ack", tone: "amber", icon: "clock" },
  { kind: "normal", tone: "mint", icon: "check" },
  { kind: "duplicate", tone: "violet", icon: "copy" },
  {
    kind: "retry-timeout",
    tone: "amber",
    icon: "clock",
  },
  { kind: "invalid-hmac", tone: "red", icon: "shield" },
  { kind: "burst", tone: "blue", icon: "zap" },
];

const scenarioHelp: Record<Scenario, string> = {
  "lost-ack":
    "The receiver saves the order, but the sender times out. Retry manually to check that the order is reused.",
  normal:
    "Send a signed webhook and receive confirmation that the order was created.",
  duplicate: "Send the same event twice. The second delivery reuses the order.",
  "retry-timeout":
    "The first reply arrives too late. Watch the worker retry automatically.",
  "invalid-hmac":
    "Send an invalid HMAC signature. The receiver rejects the request before creating an order.",
  burst:
    "Send five events in quick succession, including a duplicate and an automatic retry. Uses five event slots.",
};

function canReplay(run: Run) {
  return (
    run.number === run.delivery.run && run.status === "failed" && run.number < 5
  );
}

type Selection =
  { runId: string; followDelivery?: string } | { batch: string[] };

function BurstSummary({
  eventIds,
  snapshot,
}: {
  eventIds: string[];
  snapshot: Snapshot;
}) {
  const deliveries = snapshot.deliveries.filter((d) =>
    eventIds.includes(d.eventId),
  );
  if (deliveries.length !== eventIds.length)
    return (
      <span data-testid="batch">
        Burst summary requires all five events in the recent delivery feed.
      </span>
    );
  const completed = deliveries.filter((d) => terminal(d.status)).length;
  const failed = deliveries.filter((d) => d.status === "failed").length;
  const attempts = deliveries.flatMap((d) => d.attempts);
  const orders = snapshot.orders.filter((order) =>
    eventIds.includes(order.eventId),
  ).length;
  const duplicates = attempts.filter((a) => a.receipt === "duplicate").length;
  const done = completed === eventIds.length;
  return (
    <div data-testid="batch">
      <strong data-tone={failed ? "failed" : done ? "delivered" : undefined}>
        {done ? "Burst completed" : "Burst in progress"} · {completed} of{" "}
        {eventIds.length} events finished
        {failed > 0 && " · " + failed + " failed"}
      </strong>
      <span>
        {attempts.length} {attempts.length === 1 ? "attempt" : "attempts"} ·{" "}
        {orders} {orders === 1 ? "order" : "orders"} · {duplicates}{" "}
        {duplicates === 1 ? "duplicate" : "duplicates"} prevented
      </span>
    </div>
  );
}

function latestReceipt(run?: Run) {
  return run?.attempts.filter((attempt) => attempt.receipt).at(-1)?.receipt;
}

function ReplayGuide({
  run,
  orderId,
  pending,
  replay,
}: {
  run: Run;
  orderId?: string;
  pending: boolean;
  replay: () => void;
}) {
  const receipt = latestReceipt(run);
  if (
    run.number > 1 &&
    run.status === "delivered" &&
    receipt === "duplicate" &&
    orderId
  ) {
    return (
      <p className="guide success" role="status">
        <strong>Duplicate prevented</strong> The receiver recognized the event
        and reused order <code title={orderId}>{orderId.slice(0, 8)}</code>
      </p>
    );
  }
  if (run.delivery.scenario !== "lost-ack" || run.number !== run.delivery.run)
    return null;
  if (!terminal(run.status)) {
    return (
      <p className="guide" role="status">
        {run.number > 1
          ? "Retrying the same event. Waiting for the receiver…"
          : receipt === "created"
            ? "The order is saved. The sender waits up to five seconds for a reply."
            : "Sending the order. The receiver will delay its reply."}
      </p>
    );
  }
  if (
    !canReplay(run) ||
    run.attempts.at(-1)?.outcome !== "timeout" ||
    receipt !== "created" ||
    !orderId
  )
    return null;
  return (
    <div className="guide">
      <span role="status">
        Order <code title={orderId}>{orderId.slice(0, 8)}</code> was saved. Send
        the same event again to check for a duplicate.
      </span>
      <button
        type="button"

        disabled={pending}
        onClick={replay}
      >
        <Icon name="replay" /> Retry Same Event
      </button>
    </div>
  );
}

function Inspector({
  run,
  orderId,
  pending,
  canCreateEvent,
  action,
}: {
  run?: Run;
  orderId?: string;
  pending: boolean;
  canCreateEvent: boolean;
  action: (kind: ReplayAction) => void;
}) {
  const [tab, setTab] = useState<Tab>("attempts");
  const current = run?.number === run?.delivery.run;
  const last = run?.attempts.at(-1);
  const activeReceipt = latestReceipt(run);
  const receiver =
    activeReceipt === "duplicate"
      ? "Existing order reused"
      : activeReceipt === "created"
        ? "Order written"
        : last?.httpStatus === 401
          ? "Signature rejected"
          : "No receiver receipt recorded";
  const acknowledgment =
    last?.httpStatus != null
      ? "HTTP " + last.httpStatus
      : last?.outcome === "timeout"
        ? "Timed out"
        : "—";
  let payload = run?.delivery.payload ?? "";
  try {
    const body: unknown = JSON.parse(payload);
    payload = JSON.stringify(body, null, 2);
  } catch {
    /* Show the stored text if it could not be formatted. */
  }

  return (
    <section className="panel inspector" id="inspector" aria-label="Inspector">
      <div className="panel-head">
        <div>
          <h2>Inspector</h2>
        </div>
        {run && (
          <span
            className="badge"
            data-state={
              outcome(run) === "Deduplicated" ? "duplicate" : run.status
            }
          >
            {outcome(run)}
          </span>
        )}
      </div>
      {!run ? (
        <p className="empty">
          Select a run to inspect its request, receiver outcome, and delivery
          attempts.
        </p>
      ) : (
        <>
          <dl className="lifecycle" aria-label="Run evidence">
            <div>
              <dt>Event</dt>
              <dd data-evidence="confirmed">Stored</dd>
            </div>
            <div>
              <dt>Worker</dt>
              <dd data-evidence={last ? "confirmed" : undefined}>
                {last ? "Processing started" : "Waiting to start"}
              </dd>
            </div>
            <div>
              <dt>Receiver</dt>
              <dd
                data-evidence={
                  activeReceipt === "duplicate"
                    ? "duplicate"
                    : activeReceipt === "created"
                      ? "confirmed"
                      : last?.httpStatus === 401
                        ? "error"
                        : undefined
                }
              >
                {receiver}
              </dd>
            </div>
            <div>
              <dt>Sender</dt>
              <dd
                data-evidence={
                  last?.outcome === "delivered"
                    ? "confirmed"
                    : last?.outcome === "timeout" || last?.outcome === "http"
                      ? "error"
                      : undefined
                }
              >
                {acknowledgment}
              </dd>
            </div>
          </dl>
          <dl className="identity">
            <dt>Run</dt>
            <dd>
              <code>{runLabel(run)}</code>
            </dd>
            <dt>Event ID</dt>
            <dd>
              <code data-testid="selected-event">{run.delivery.eventId}</code>
            </dd>
            {orderId && (
              <>
                <dt>Order</dt>
                <dd>
                  <code data-testid="selected-order">{orderId}</code>
                </dd>
              </>
            )}
          </dl>
          {run.reason && <p className="run-reason">{run.reason}</p>}
          <div className="inspector-actions">
            <button
              type="button"
              className="compact"
              disabled={!canReplay(run) || pending}
              onClick={() => action("replay-original")}
            >
              <span className="action-icon" aria-hidden="true">
                <Icon name="replay" />
              </span>
              Retry Same Event
            </button>
            <button
              type="button"
              className="compact"
              disabled={
                !current || !terminal(run.status) || pending || !canCreateEvent
              }
              onClick={() => action("replay-new")}
            >
              Send as New Event
            </button>
          </div>
          <p className="replay-help">
            Retry Same Event keeps the event ID. Send as New Event creates a
            fresh ID and can create another order.
          </p>
          <div className="tabs" role="group" aria-label="Inspector views">
            {(["payload", "headers", "attempts"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={tab === view}
                onClick={() => setTab(view)}
              >
                {view === "headers"
                  ? "Safe headers"
                  : view === "payload"
                    ? "Payload"
                    : "Attempts (" + run.attempts.length + ")"}
              </button>
            ))}
          </div>
          {tab === "payload" && (
            <pre tabIndex={0} aria-label="Stored payload">
              {payload}
            </pre>
          )}
          {tab === "headers" &&
            (!run.attempts.length ? (
              <p className="empty">
                Headers appear when the worker claims an attempt.
              </p>
            ) : (
              <ol className="attempts" aria-label="Sanitized headers">
                {run.attempts.map((attempt) => (
                  <li key={attempt.id}>
                    <strong>Attempt {attempt.number}</strong>
                    <dl className="headers">
                      {Object.entries(attempt.headers).map(([name, value]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd>
                            <code>{value}</code>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ol>
            ))}
          {tab === "attempts" &&
            (!run.attempts.length ? (
              <p className="empty">Waiting for the worker to claim this run.</p>
            ) : (
              <ol className="attempts" aria-label="Delivery attempts">
                {run.attempts.map((attempt) => {
                  const duration = attempt.finishedAt
                    ? Date.parse(String(attempt.finishedAt)) -
                      Date.parse(String(attempt.startedAt))
                    : null;
                  return (
                    <li key={attempt.id} data-testid="attempt">
                      <div className="attempt-title">
                        <strong>Attempt {attempt.number}</strong>
                        <span className="badge" data-state={attempt.outcome}>
                          {attemptLabel[attempt.outcome]}
                        </span>
                        <code data-http={attempt.outcome}>
                          {attempt.httpStatus === null
                            ? "—"
                            : "HTTP " + attempt.httpStatus}
                        </code>
                      </div>
                      <p>{attempt.detail ?? "Waiting for acknowledgment…"}</p>
                      <small>
                        <code>{attempt.id}</code> · {clock(attempt.startedAt)}
                        {duration === null ? "" : " · " + duration + " ms"}
                      </small>
                    </li>
                  );
                })}
              </ol>
            ))}
        </>
      )}
    </section>
  );
}

export default function Dashboard() {
  const [live, setLive] = useState<Snapshot>(blank);
  const [eventSlots, setEventSlots] = useState(fullEventSlotBucket);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selection, select] = useState<Selection>({ runId: "" });
  const [filter, setFilter] = useState<Filter>("all");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [observed, setObserved] = useState<Set<string>>(() => new Set());
  const [observedWaiting, setObservedWaiting] = useState<Set<string>>(
    () => new Set(),
  );
  const [animated, setAnimated] = useState<Set<string>>(() => new Set());
  const seen = useRef<Set<string> | undefined>(undefined);
  const latest = useRef(0);

  function syncEventSlots({ slots, nextRefillInMs }: EventSlotAvailability) {
    setEventSlots({
      slots,
      nextRefillAt:
        nextRefillInMs === null ? null : performance.now() + nextRefillInMs,
    });
  }

  async function refresh() {
    const version = ++latest.current;
    try {
      const result = await fetch("/api/deliveries", { cache: "no-store" });
      if (!result.ok) return false;
      const snapshot = (await result.json()) as Snapshot;
      if (version === latest.current) {
        const ids = runsOf(snapshot).map(({ id }) => id);
        if (seen.current) {
          const fresh = ids.filter((id) => !seen.current?.has(id));
          if (fresh.length)
            setAnimated((prior) => new Set([...prior, ...fresh]));
        }
        seen.current = new Set(ids);
        const waiting = snapshot.queue?.runIds ?? [];
        if (waiting.length)
          setObservedWaiting((prior) => new Set([...prior, ...waiting]));
        setLive(snapshot);
        syncEventSlots(snapshot.eventSlots);
        setLoaded(true);
      }
      return true;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    let source: EventSource | undefined;
    let disposed = false;
    async function health() {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!disposed) setReady(response.ok);
      } catch {
        if (!disposed) setReady(false);
      }
    }
    function connect() {
      void refresh().then((loaded) => {
        if (
          !loaded ||
          disposed ||
          (source && source.readyState !== EventSource.CLOSED)
        )
          return;
        source = new EventSource("/api/stream");
        source.onopen = () => {
          setConnected(true);
          void refresh();
        };
        source.onerror = () => setConnected(false);
        source.addEventListener("update", (event: Event) => {
          if (event instanceof MessageEvent && typeof event.data === "string") {
            try {
              const signal = JSON.parse(event.data) as { runId?: unknown };
              if (typeof signal.runId === "string") {
                const runId = signal.runId;
                setObserved((prior) =>
                  prior.has(runId) ? prior : new Set([...prior, runId]),
                );
              }
            } catch {
              /* Any stream event can still request a fresh snapshot. */
            }
          }
          void refresh();
        });
      });
    }
    function refreshOnReturn() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", refreshOnReturn);
    void health();
    connect();
    const timer = setInterval(() => {
      void health();
      if (source?.readyState !== EventSource.OPEN) connect();
    }, 3500);
    return () => {
      document.removeEventListener("visibilitychange", refreshOnReturn);
      disposed = true;
      source?.close();
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const { nextRefillAt } = eventSlots;
    if (nextRefillAt === null) return;
    const timer = setTimeout(
      () => {
        const now = Math.max(nextRefillAt, performance.now());
        setEventSlots((current) =>
          current === eventSlots ? refillEventSlots(current, now) : current,
        );
      },
      Math.max(0, Math.ceil(nextRefillAt - performance.now())),
    );
    return () => clearTimeout(timer);
  }, [eventSlots]);

  const liveRuns = runsOf(live);
  const rows = liveRuns.filter(
    ({ status }) =>
      filter === "all" ||
      (filter === "active"
        ? !terminal(status)
        : filter === "finished"
          ? status === "delivered"
          : status === "failed"),
  );
  const selected =
    "batch" in selection
      ? undefined
      : liveRuns.find(({ id, delivery, number }) =>
          selection.followDelivery
            ? delivery.id === selection.followDelivery &&
              number === delivery.run
            : id === selection.runId,
        );
  const order = live.orders.find(
    ({ eventId }) => eventId === selected?.delivery.eventId,
  );
  const focused = selected ?? liveRuns[0];
  const last = focused?.attempts.at(-1);
  const receipt = latestReceipt(focused);
  const scope = live.queue ? String(live.queue.waiting) : "—";
  const { slots } = eventSlots;
  const packets = liveRuns
    .filter(({ id }) => animated.has(id))
    .map((run) => ({
      run,
      route: trace(run, observedWaiting.has(run.id), observed.has(run.id)),
    }));

  async function submit(action: Action) {
    if (pending) return;
    setPending(true);
    setNotice("");
    try {
      const replay = action === "replay-original" || action === "replay-new";
      const response = replay
        ? await fetch(
            "/api/deliveries/" +
              (selected?.delivery.id ?? "") +
              "/replay?mode=" +
              (action === "replay-new" ? "new" : "original"),
            {
              method: "POST",
              headers: { "idempotency-key": crypto.randomUUID() },
            },
          )
        : await fetch("/api/events", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": crypto.randomUUID(),
            },
            body: JSON.stringify({
              type: "order.created",
              order: { sku: "DESK-LAMP", quantity: 1 },
              scenario: action,
            }),
          });
      const result = (await response.json()) as {
        runId?: string;
        deliveryId?: string;
        error?: string;
        eventSlots?: EventSlotAvailability;
        deliveries?: { runId: string; eventId: string }[];
      };
      if (response.status === 429 && result.eventSlots) {
        ++latest.current;
        syncEventSlots(result.eventSlots);
        await refresh();
        return;
      }
      if (!response.ok || !result.runId)
        throw new Error(result.error ?? "Could not start delivery");
      const ids = result.deliveries?.map(({ runId }) => runId) ?? [
        result.runId,
      ];
      setAnimated((prior) =>
        action === "burst" ? new Set(ids) : new Set([...prior, ...ids]),
      );
      if (action === "burst" && result.deliveries)
        select({ batch: result.deliveries.map((d) => d.eventId) });
      else
        select({
          runId: result.runId,
          followDelivery:
            action === "duplicate" ? result.deliveryId : undefined,
        });
      setFilter("all");
      await refresh();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "The request could not be completed",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="console">
      <header className="command-bar">
        <div className="top">
          <div className="wordmark">
            <span aria-hidden="true">
              <Icon name="activity" />
            </span>
            <div>
              <strong>HookRelay · Webhook Delivery Engine</strong>
              <small>
                Signed webhooks, automatic retries and duplicate prevention
              </small>
            </div>
          </div>
          <div className="top-actions">
            <div className="health" role="status">
              <i data-ready={ready} aria-hidden="true" />
              {ready ? "Engine ready" : "Engine waking"}
            </div>
            <a
              className="repository-link"
              href="https://github.com/NairiGy/hookrelay"
            >
              GitHub
              <Icon name="externalLink" />
            </a>
          </div>
        </div>
        <section className="trigger-panel" aria-label="Trigger scenarios">
          <div className="panel-head">
            <div>
              <h1>Trigger scenario</h1>
            </div>
            <div className="capacity">
              <span role="status">
                {slots === 0
                  ? "Cooling down — slots refilling..."
                  : slots < BURST_EVENT_SLOTS
                    ? "Burst needs five slots. One slot refills every 2 seconds."
                    : slots < EVENT_SLOT_CAPACITY
                      ? "One slot refills every 2 seconds."
                      : null}
              </span>
              <strong className="slot-pill">
                {slots}/{EVENT_SLOT_CAPACITY} event slots
              </strong>
            </div>
          </div>
          <div className="scenario-actions">
            {scenarioActions.map(({ kind, tone, icon }) => (
              <Fragment key={kind}>
                <button
                  type="button"
                  data-scenario={kind}
                  data-tone={tone}
                  disabled={
                    !loaded ||
                    pending ||
                    slots < (kind === "burst" ? BURST_EVENT_SLOTS : 1)
                  }
                  aria-describedby={kind + "-help"}
                  title={scenarioHelp[kind]}
                  onClick={() => {
                    void submit(kind);
                  }}
                >
                  <span className="action-icon" aria-hidden="true">
                    <Icon name={icon} />
                  </span>
                  {kind === "burst" ? "Burst (5×)" : scenarioLabel[kind]}
                </button>
                <span className="sr-only" id={kind + "-help"}>
                  {scenarioHelp[kind]}
                </span>
                {kind === "lost-ack" && (
                  <span className="scenario-divider" aria-hidden="true" />
                )}
              </Fragment>
            ))}
          </div>
          {notice && (
            <p className="error" role="alert">
              {notice}
            </p>
          )}
        </section>
      </header>
      <section className="overview" aria-label="Delivery overview">
        <div className="result" role="status">
          {"batch" in selection ? (
            <BurstSummary eventIds={selection.batch} snapshot={live} />
          ) : focused ? (
            <>
              <span>
                {selected ? "Selected" : "Latest"} · {runLabel(focused)}
              </span>
              <span>
                Sender{" "}
                <b data-tone={focused.status}>
                  {last?.outcome === "timeout" && focused.status === "failed"
                    ? "Timed out"
                    : last?.httpStatus != null
                      ? "HTTP " + last.httpStatus
                      : outcome(focused)}
                </b>
              </span>
              <span>
                Receiver{" "}
                <b
                  data-tone={
                    receipt
                      ? "delivered"
                      : last?.httpStatus === 401
                        ? "failed"
                        : undefined
                  }
                >
                  {receipt === "duplicate"
                    ? "Order reused"
                    : receipt === "created"
                      ? "Order created"
                      : last?.httpStatus === 401
                        ? "Signature rejected"
                        : "No receipt yet"}
                </b>
              </span>
            </>
          ) : loaded ? (
            <span>
              <strong>Can you safely retry a failed webhook?</strong>
              <span>
                Start with Lost Response to see how the receiver prevents a
                duplicate order.
              </span>
            </span>
          ) : (
            "Loading outcomes…"
          )}
        </div>
        <div className="totals">
          <h2 id="session-totals">Session totals</h2>
          <dl className="metrics" aria-labelledby="session-totals">
            <div>
              <dt>Delivery attempts</dt>
              <dd data-testid="attempts-total">
                {loaded ? live.summary.attempts : "—"}
              </dd>
            </div>
            <div>
              <dt>Orders created</dt>
              <dd data-testid="orders">{loaded ? live.orders.length : "—"}</dd>
            </div>
            <div>
              <dt>Duplicates prevented</dt>
              <dd data-testid="duplicates">
                {loaded ? live.summary.duplicates : "—"}
              </dd>
            </div>
          </dl>
        </div>
        {selected && (
          <ReplayGuide
            run={selected}
            orderId={order?.id}
            pending={pending}
            replay={() => void submit("replay-original")}
          />
        )}
      </section>
      <ArchitectureFlow
        selected={
          selected && {
            run: selected,
            route: trace(
              selected,
              observedWaiting.has(selected.id),
              observed.has(selected.id),
            ),
          }
        }
        packets={packets}
        queue={scope}
      />
      <div className="workspace">
        <section className="panel stream" aria-labelledby="delivery-runs-title">
          <h2 id="delivery-runs-title">Delivery Runs</h2>
          <div className="stream-meta">
            <span className="stream-connection" data-connected={connected}>
              {connected ? "Live updates" : "Connecting"}
            </span>
            <span className="run-count">
              {rows.length} {rows.length === 1 ? "run" : "runs"}
            </span>
            <label>
              <span className="sr-only">Filter runs</span>
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value as Filter)}
              >
                <option value="all">All runs</option>
                <option value="active">In progress</option>
                <option value="failed">Failed</option>
                <option value="finished">Delivered</option>
              </select>
            </label>
          </div>
          {rows.length ? (
            <ul className="run-list">
              {rows.map((run) => (
                <li key={run.id}>
                  <button
                    type="button"
                    className="run-row"
                    data-testid="run-row"
                    data-run-id={run.id}
                    data-event={run.delivery.eventId}
                    aria-pressed={selected?.id === run.id}
                    aria-controls="inspector"
                    onClick={() => select({ runId: run.id })}
                  >
                    <span className="run-description">
                      <strong>{scenarioLabel[run.delivery.scenario]}</strong>
                      <small>
                        <code>{runLabel(run)}</code> · {run.attempts.length}{" "}
                        {run.attempts.length === 1 ? "attempt" : "attempts"} ·{" "}
                        {clock(run.time)}
                      </small>
                    </span>
                    <span
                      className="badge"
                      data-state={
                        outcome(run) === "Deduplicated"
                          ? "duplicate"
                          : run.status
                      }
                    >
                      {outcome(run)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">
              {loaded
                ? liveRuns.length
                  ? "No runs match this filter."
                  : "Choose Lost Response above to try a manual retry."
                : "Loading deliveries…"}
            </p>
          )}
        </section>
        <Inspector
          run={selected}
          orderId={order?.id}
          pending={pending}
          canCreateEvent={slots > 0}
          action={(action) => {
            void submit(action);
          }}
        />
      </div>
    </main>
  );
}
