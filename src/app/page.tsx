"use client";

import { useEffect, useRef, useState } from "react";
import type { snapshot } from "../server/store";

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
type Delivery = Snapshot["deliveries"][number];
const statusNames: Record<Delivery["status"], string> = {
  queued: "Queued",
  sending: "Sending",
  retrying: "Retry scheduled",
  failed: "Failed",
  delivered: "Delivered",
};
const attemptNames: Record<Delivery["attempts"][number]["outcome"], string> = {
  sending: "Sending",
  delivered: "Acknowledged",
  timeout: "Timeout",
  network: "Network error",
  http: "HTTP error",
  interrupted: "Interrupted",
};
const clock = (value: Date) =>
  new Date(String(value)).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export default function Dashboard() {
  const [data, setData] = useState<Snapshot>({ deliveries: [], orders: [] });
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selectedId, select] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const latest = useRef(0);

  async function refresh() {
    const version = ++latest.current;
    try {
      const result = await fetch("/api/deliveries", { cache: "no-store" });
      if (!result.ok) return false;
      const snapshot = (await result.json()) as Snapshot;
      if (version === latest.current) {
        setData(snapshot);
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
        source.addEventListener("update", () => {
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

  const selected =
    data.deliveries.find(({ id }) => id === selectedId) ?? data.deliveries[0];
  const order = data.orders.find(
    ({ eventId }) => eventId === selected?.eventId,
  );

  async function submit(action: "normal" | "lost-ack" | "replay") {
    if (pending) return;
    setPending(true);
    setNotice("");
    try {
      const response =
        action === "replay"
          ? await fetch("/api/deliveries/" + (selected?.id ?? "") + "/replay", {
              method: "POST",
            })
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
        deliveryId?: string;
        error?: string;
      };
      if (!response.ok || !result.deliveryId)
        throw new Error(result.error ?? "Could not start delivery");
      select(result.deliveryId);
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
    <main>
      <header className="top">
        <a href="/" className="brand">
          <span aria-hidden="true">↗</span> HookRelay
        </a>
        <div className="engine" role="status">
          <i data-ready={ready} />
          {ready ? "Engine ready" : "Engine waking"}
        </div>
      </header>
      <section className="intro" aria-labelledby="title">
        <p className="eyebrow">Webhook delivery console</p>
        <h1 id="title">Replay a failed webhook.</h1>
        <p>
          The receiver can save an order even when its acknowledgment never
          arrives. See what happens when you send the same event again.
        </p>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!loaded || pending}
            onClick={() => {
              void submit("lost-ack");
            }}
          >
            Simulate lost acknowledgment
          </button>
          <button
            type="button"
            disabled={!loaded || pending}
            onClick={() => {
              void submit("normal");
            }}
          >
            Send healthy event
          </button>
        </div>
        {notice && (
          <p className="error" role="alert">
            {notice}
          </p>
        )}
      </section>
      <section className="workspace" aria-label="Delivery console">
        <div className="feed panel">
          <div className="panel-title">
            <h2>Deliveries</h2>
            <span className="meta">
              {connected ? "Live updates" : "Connecting"}
            </span>
          </div>
          {data.deliveries.length === 0 ? (
            <p className="empty">
              {loaded
                ? "No events yet. Run the simulation to see its attempts here."
                : "Loading deliveries…"}
            </p>
          ) : (
            <ul>
              {data.deliveries.map((delivery) => (
                <li key={delivery.id}>
                  <button
                    type="button"
                    className="entry"
                    aria-pressed={selected?.id === delivery.id}
                    aria-controls="inspector"
                    onClick={() => select(delivery.id)}
                  >
                    <div>
                      <strong>order.created</strong>
                      <small>
                        {delivery.scenario === "lost-ack"
                          ? "Lost acknowledgment"
                          : "Healthy event"}
                      </small>
                    </div>
                    <span className="badge" data-state={delivery.status}>
                      {statusNames[delivery.status]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="inspector panel" id="inspector">
          <div className="panel-title">
            <h2>Attempt inspector</h2>
            {selected?.status === "failed" && (
              <button
                type="button"
                className="primary small"
                disabled={pending}
                onClick={() => {
                  void submit("replay");
                }}
              >
                Replay
              </button>
            )}
          </div>
          {!selected ? (
            <p className="empty">
              Select a delivery to inspect its outcome and receiver order.
            </p>
          ) : (
            <>
              <div className="identity">
                <span>Event ID</span>
                <code>{selected.eventId}</code>
              </div>
              {selected.reason && <p className="reason">{selected.reason}</p>}
              {order && (
                <p className="receiver-line">
                  Receiver order <code>{order.id}</code>
                </p>
              )}
              {selected.failures
                .filter(({ run }) => run < selected.run)
                .map(({ run, reason }) => (
                  <p className="reason" key={run}>
                    Run {run} ended: {reason}
                  </p>
                ))}
              <ol className="history" aria-label="Delivery attempts">
                {selected.attempts.map((attempt) => (
                  <li key={attempt.id} data-testid="attempt">
                    <div className="entry-heading">
                      <strong>
                        Run {attempt.run} · Attempt {attempt.number}
                      </strong>
                      <span className="badge" data-state={attempt.outcome}>
                        {attemptNames[attempt.outcome]}
                      </span>
                    </div>
                    <p>
                      {attempt.detail ?? "Waiting for acknowledgment…"}{" "}
                      <small>{clock(attempt.startedAt)}</small>
                    </p>
                    <details>
                      <summary>Attempt metadata</summary>
                      <dl>
                        <dt>Attempt ID</dt>
                        <dd>
                          <code>{attempt.id}</code>
                        </dd>
                        <dt>HTTP status</dt>
                        <dd>{attempt.httpStatus ?? "—"}</dd>
                        <dt>Webhook ID</dt>
                        <dd>
                          <code>{attempt.headers["x-webhook-id"]}</code>
                        </dd>
                        <dt>Timestamp</dt>
                        <dd>{attempt.headers["x-webhook-timestamp"]}</dd>
                        <dt>Signature</dt>
                        <dd>{attempt.headers["x-webhook-signature"]}</dd>
                      </dl>
                    </details>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </section>
      <aside className="tally">
        <div>
          <h2>Receiver orders</h2>
          <p>Orders actually saved in this demo session.</p>
        </div>
        <strong data-testid="orders">{data.orders.length}</strong>
      </aside>
    </main>
  );
}
