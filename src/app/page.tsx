"use client";

import { useEffect, useRef, useState } from "react";
import {
  BURST_EVENT_SLOTS,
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
  deliveries: [],
  orders: [],
  queue: null,
  eventSlots: { slots: EVENT_SLOT_CAPACITY, nextRefillInMs: null },
};
const scenarioActions: {
  kind: Scenario;
  title: string;
  tone: string;
  icon: IconName;
}[] = [
  { kind: "normal", title: "Happy Path", tone: "mint", icon: "check" },
  { kind: "duplicate", title: "Duplicate Event", tone: "mint", icon: "copy" },
  {
    kind: "retry-timeout",
    title: "Timeout + Retry",
    tone: "amber",
    icon: "clock",
  },
  { kind: "invalid-hmac", title: "Invalid HMAC", tone: "red", icon: "shield" },
  { kind: "burst", title: "Burst (5×)", tone: "blue", icon: "zap" },
  {
    kind: "lost-ack",
    title: "Simulate lost acknowledgment",
    tone: "amber",
    icon: "clock",
  },
];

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
  const receipts =
    run?.attempts.flatMap(({ receipt }) => (receipt ? [receipt] : [])) ?? [];
  const activeReceipt = receipts.at(-1);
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
        ? "No response"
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
              <dt>Admission</dt>
              <dd data-evidence="confirmed">Stored</dd>
            </div>
            <div>
              <dt>Worker</dt>
              <dd data-evidence={last ? "confirmed" : undefined}>
                {last ? "Attempt claimed" : "Awaiting claim"}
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
              <dt>Acknowledgment</dt>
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
              disabled={
                !current ||
                run.status !== "failed" ||
                run.number >= 5 ||
                pending
              }
              onClick={() => action("replay-original")}
            >
              <span className="action-icon" aria-hidden="true">
                <Icon name="replay" />
              </span>
              Replay Original
            </button>
            <button
              type="button"
              className="compact"
              disabled={
                !current || !terminal(run.status) || pending || !canCreateEvent
              }
              onClick={() => action("replay-new")}
            >
              Replay as New Event
            </button>
          </div>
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
  const [paused, setPaused] = useState<Snapshot>();
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selectedId, select] = useState("");
  const [hoveredId, hover] = useState("");
  const [focusedId, focus] = useState("");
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
    void health();
    connect();
    const timer = setInterval(() => {
      void health();
      if (source?.readyState !== EventSource.OPEN) connect();
    }, 3500);
    return () => {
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

  const display = paused ?? live;
  const liveRuns = runsOf(live);
  const displayed = runsOf(display);
  const displayIds = new Set(displayed.map(({ id }) => id));
  const buffer = paused
    ? liveRuns.filter(({ id }) => !displayIds.has(id)).length
    : 0;
  const rows = displayed.filter(
    ({ status }) =>
      filter === "all" ||
      (filter === "active"
        ? !terminal(status)
        : filter === "finished"
          ? status === "delivered"
          : status === "failed"),
  );
  const selected = rows.find(({ id }) => id === selectedId) ?? rows[0];
  const order = display.orders.find(
    ({ eventId }) => eventId === selected?.delivery.eventId,
  );
  const highlighted =
    rows.find(({ id }) => id === (hoveredId || focusedId)) ?? selected;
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
        error?: string;
        eventSlots?: EventSlotAvailability;
        deliveries?: { runId: string }[];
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
      setAnimated((prior) => new Set([...prior, ...ids]));
      if (!paused) {
        select(result.runId);
        setFilter("all");
      }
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

  function togglePause() {
    if (paused) {
      setPaused(undefined);
      void refresh();
    } else setPaused(live);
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
              <strong>HookRelay</strong>
              <small>Webhook observability</small>
            </div>
          </div>
          <div className="health" role="status">
            <i data-ready={ready} />
            {ready ? "Engine ready" : "Engine waking"}
          </div>
        </div>
        <ol className="pipeline" aria-label="Webhook pipeline">
          <li>
            <span aria-hidden="true">
              <Icon name="check" />
            </span>
            <div>
              <strong>API Ingest</strong>
              <small>Store and enqueue</small>
            </div>
          </li>
          <li>
            <span aria-hidden="true">
              <Icon name="check" />
            </span>
            <div>
              <strong>BullMQ Worker</strong>
              <small>Sign and send</small>
            </div>
          </li>
          <li>
            <span aria-hidden="true">
              <Icon name="check" />
            </span>
            <div>
              <strong>Receiver</strong>
              <small>Verify and deduplicate</small>
            </div>
          </li>
          <li data-live={connected}>
            <span aria-hidden="true">
              <Icon name="radio" />
            </span>
            <div>
              <strong>SSE Stream</strong>
              <small>Push live updates</small>
            </div>
          </li>
        </ol>
        <section className="trigger-panel" aria-label="Trigger scenarios">
          <div className="panel-head">
            <div>
              <h1>Trigger scenario</h1>
            </div>
            <div className="capacity">
              <strong>
                {slots} of {EVENT_SLOT_CAPACITY} event slots left
              </strong>
              <span role="status">
                {slots === 0
                  ? "Cooling down — slots refilling..."
                  : slots < BURST_EVENT_SLOTS
                    ? "Burst needs five slots. One slot refills every 2 seconds."
                    : "One slot refills every 2 seconds."}
              </span>
            </div>
          </div>
          <div className="scenario-actions">
            {scenarioActions.map(({ kind, title, tone, icon }) => (
              <button
                key={kind}
                type="button"
                data-tone={tone}
                disabled={
                  !loaded ||
                  pending ||
                  slots < (kind === "burst" ? BURST_EVENT_SLOTS : 1)
                }
                aria-describedby={kind === "burst" ? "burst-help" : undefined}
                onClick={() => {
                  void submit(kind);
                }}
              >
                <span className="action-icon" aria-hidden="true">
                  <Icon name={icon} />
                </span>
                {title}
              </button>
            ))}
          </div>
          <span className="sr-only" id="burst-help">
            Burst requires five event slots in this visitor session.
          </span>
          {notice && (
            <p className="error" role="alert">
              {notice}
            </p>
          )}
        </section>
      </header>
      <ArchitectureFlow
        selected={
          highlighted
            ? trace(
                highlighted,
                observedWaiting.has(highlighted.id),
                observed.has(highlighted.id),
              )
            : []
        }
        packets={packets}
        queue={scope}
      />
      <div className="workspace">
        <section className="panel stream" aria-label="Task Runs Stream">
          <div className="panel-head">
            <div>
              <h2>Task Runs Stream</h2>
            </div>
            <div className="stream-actions">
              <span className="badge" data-testid="queue">
                Queue: {scope}
              </span>
              <button type="button" className="compact" onClick={togglePause}>
                <span className="action-icon" aria-hidden="true">
                  <Icon name={paused ? "play" : "pause"} />
                </span>
                {paused ? "Resume stream" : "Pause stream"}
              </button>
            </div>
          </div>
          <div className="stream-meta">
            <span className="stream-connection" data-connected={connected}>
              {connected ? "Live updates" : "Connecting"}
            </span>
            <span aria-live="polite" data-testid="buffer">
              {paused ? buffer + " buffered" : ""}
            </span>
            <span className="run-count">
              {rows.length} {rows.length === 1 ? "run" : "runs"}
            </span>
            <label>
              <span className="sr-only">Filter runs</span>
              <select
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value as Filter);
                  hover("");
                  focus("");
                }}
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
                    onClick={() => select(run.id)}
                    onMouseEnter={() => hover(run.id)}
                    onMouseLeave={() => hover("")}
                    onFocus={() => focus(run.id)}
                    onBlur={() => focus("")}
                  >
                    <span className="run-indicator" aria-hidden="true" />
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
                ? displayed.length
                  ? "No runs match this filter."
                  : "Trigger a delivery to see its route and outcome."
                : "Loading deliveries…"}
            </p>
          )}
          <div className="order-tally">
            <span>Receiver orders in this session</span>
            <strong data-testid="orders">{display.orders.length}</strong>
          </div>
        </section>
        <Inspector
          run={selected}
          orderId={order?.id}
          pending={pending || Boolean(paused)}
          canCreateEvent={slots > 0}
          action={(action) => {
            void submit(action);
          }}
        />
      </div>
    </main>
  );
}
