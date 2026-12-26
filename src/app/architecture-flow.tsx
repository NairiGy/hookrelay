"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { burstSteps } from "../burst";
import { diagram, lanes, nodes, paths } from "./flow-paths";
import type { Edge, Node, Wire } from "./flow-paths";
import { Icon } from "./console-icon";
import { outcome, runLabel, terminal } from "./runs";
import type { Run } from "./runs";

interface Packet {
  run: Run;
  route: Edge[];
}
const burstPacketGapMs = 160;
const wires = Object.entries(paths) as [Edge, Wire][];
function diagramBox([x, y, width, height]: readonly [
  number,
  number,
  number,
  number,
]) {
  return {
    left: (x / diagram.width) * 100 + "%",
    top: (y / diagram.height) * 100 + "%",
    width: (width / diagram.width) * 100 + "%",
    height: (height / diagram.height) * 100 + "%",
  };
}
const motionQuery = "(prefers-reduced-motion: reduce)";
const matchesMotion = () => window.matchMedia(motionQuery).matches;
const serverMotion = () => true;
function watchMotion(listener: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

type OutcomeHighlight = {
  tone: "delivered" | "deduplicated" | "retrying" | "failed";
  node: Node;
  label: string;
  edges: Edge[];
  showRetry?: boolean;
};

function outcomeHighlight(run: Run | undefined): OutcomeHighlight | undefined {
  switch (run?.status) {
    case "delivered": {
      const showRetry = run.attempts.length > 1;
      return outcome(run) === "Deduplicated"
        ? {
            tone: "deduplicated",
            node: "receiver",
            label: showRetry
              ? "Retried · Order reused"
              : "Existing order reused",
            edges: ["duplicate", "duplicateReturn"],
            showRetry,
          }
        : {
            tone: "delivered",
            node: "postgres",
            label: showRetry ? "Retried · Order written" : "Order written",
            edges: ["receipt"],
            showRetry,
          };
    }
    case "retrying":
      return {
        tone: "retrying",
        node: "redis",
        label: "Retry scheduled",
        edges: ["retry"],
      };
    case "failed": {
      const last = run.attempts.at(-1);
      if (last?.httpStatus === 401)
        return {
          tone: "failed",
          node: "receiver",
          label: "401 · Signature rejected",
          edges: ["reject"],
        };
      if (last?.outcome === "timeout")
        return {
          tone: "failed",
          node: last.receipt ? "receiver" : "worker",
          label: "Acknowledgment timed out",
          edges: ["retry"],
        };
      return {
        tone: "failed",
        node: last?.httpStatus != null || last?.receipt ? "receiver" : "worker",
        label: "Delivery failed",
        edges: ["response"],
      };
    }
  }
}

export default function ArchitectureFlow({
  selected,
  packets,
  queue,
}: {
  selected?: Packet;
  packets: Packet[];
  queue: string;
}) {
  const [shown, show] = useState(true);
  const reduce = useSyncExternalStore(watchMotion, matchesMotion, serverMotion);
  const edges = useRef(new Map<Edge, SVGPathElement>());
  const particles = useRef(new Map<string, SVGGElement>());
  const progress = useRef(
    new Map<
      string,
      { distance: number; route: Edge[]; startsAt: number; finishedAt?: number }
    >(),
  );
  const lengths = useRef(new WeakMap<SVGPathElement, number>());
  const [finished, markFinished] = useState<Set<string>>(() => new Set());
  const moving =
    reduce || !shown ? [] : packets.filter(({ run }) => !finished.has(run.id));

  useEffect(() => {
    if (!moving.length) return;
    const burstSizes = new Map<number, number>();
    const launches = moving.map((packet) => {
      const { run } = packet;
      if (run.number !== 1) return { ...packet, delay: 0 };
      const { burstIndex } = run.delivery;
      if (burstIndex != null)
        return { ...packet, delay: burstSteps[burstIndex]?.delayMs ?? 0 };
      if (run.delivery.scenario !== "burst") return { ...packet, delay: 0 };
      // Older all-Happy-Path bursts share a timestamp and lack a stored index.
      const position = burstSizes.get(run.time) ?? 0;
      burstSizes.set(run.time, position + 1);
      return { ...packet, delay: position * burstPacketGapMs };
    });
    let last = performance.now();
    let frame = 0;
    function lengthOf(path: SVGPathElement) {
      const length = lengths.current.get(path) ?? path.getTotalLength();
      lengths.current.set(path, length);
      return length;
    }
    function tick(now: number) {
      const advance = Math.min(now - last, 45) * 0.3;
      last = now;
      const newlyFinished: string[] = [];
      for (const { run, route, delay } of launches) {
        const node = particles.current.get(run.id);
        const state = progress.current.get(run.id) ?? {
          distance: 0,
          route: [],
          startsAt: now + delay,
        };
        progress.current.set(run.id, state);
        if (now < state.startsAt) continue;
        const fork = state.route.findIndex(
          (edge, index) => edge !== route[index],
        );
        if (fork === -1) {
          state.route = route;
        } else if (route[fork]) {
          const sharedDistance = state.route
            .slice(0, fork)
            .reduce((sum, edge) => {
              const path = edges.current.get(edge);
              return sum + (path ? lengthOf(path) : 0);
            }, 0);
          if (state.distance <= sharedDistance) {
            state.route = route;
          } else if (state.route.at(-1) === "notifyRedis") {
            // A late receipt can revise a retry branch already in motion.
            // Rejoin the updated trace at the same Redis arrival.
            let visits = state.route.filter(
              (edge) => edge === "notifyRedis",
            ).length;
            const rejoin = route.findIndex(
              (edge) => edge === "notifyRedis" && --visits === 0,
            );
            if (rejoin >= fork && route[rejoin + 1])
              state.route = [...state.route, ...route.slice(rejoin + 1)];
          }
        }
        const geometry = state.route.flatMap((key) => {
          const path = edges.current.get(key);
          if (!path) return [];
          return [{ path, length: lengthOf(path) }];
        });
        if (!node || !geometry.length) continue;
        const total = geometry.reduce((sum, step) => sum + step.length, 0);
        state.distance = Math.min(state.distance + advance, total);
        node.setAttribute("data-trace", state.route.join(","));
        let distance = state.distance;
        for (const { path, length } of geometry) {
          if (distance <= length + 0.01) {
            const point = path.getPointAtLength(Math.min(distance, length));
            node.setAttribute(
              "transform",
              "translate(" + point.x + " " + point.y + ")",
            );
            node.setAttribute(
              "data-progress",
              String(Math.round(state.distance)),
            );
            node.style.visibility = "visible";
            break;
          }
          distance -= length;
        }
        if (terminal(run.status) && state.distance >= total) {
          state.finishedAt ??= now;
          if (now - state.finishedAt > 700) newlyFinished.push(run.id);
        } else state.finishedAt = undefined;
      }
      if (newlyFinished.length)
        markFinished((prior) => new Set([...prior, ...newlyFinished]));
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [moving]);

  const selectedRoute = selected?.route ?? [];
  const selectedSet = new Set(selectedRoute);
  const highlight = outcomeHighlight(selected?.run);
  const animatedEdges = new Set(moving.flatMap(({ route }) => route));
  function edgeFocus(edge: Edge) {
    if (!selectedSet.has(edge)) return;
    if (highlight?.edges.includes(edge)) return "outcome";
    if (edge === "retry" && highlight?.showRetry) return "retry";
  }
  return (
    <section
      className="panel flow-panel"
      aria-label="Live Architecture Flow"
      data-selected-trace={selectedRoute.join(",")}
      data-selected-outcome={highlight?.tone}
      data-inspecting={Boolean(selected) || undefined}
    >
      <div className="panel-head">
        <h2>Live Architecture Flow</h2>
        <button
          type="button"
          className="compact"
          aria-controls="architecture-diagram"
          aria-expanded={shown}
          onClick={() => show(!shown)}
        >
          {shown ? "Hide flow" : "Show flow"}
          <span className="flow-chevron">
            <Icon name="chevron" />
          </span>
        </button>
      </div>
      {shown && (
        <>
          <p className="flow-hint">
            Receiver and worker publish status updates. SSE signals the browser
            to refresh deliveries.
          </p>
          <div
            className="diagram-scroll"
            id="architecture-diagram"
            role="region"
            aria-label="Architecture diagram"
            tabIndex={0}
          >
            <div className="diagram-stage">
              {lanes.map(({ title, x, width }) => (
                <div
                  className="flow-lane"
                  key={title}
                  style={diagramBox([x, 20, width, 400])}
                >
                  {title}
                </div>
              ))}
              {Object.entries(nodes).map(([id, node]) => (
                <div
                  className="flow-node"
                  data-node={id}
                  data-tone={node.tone}
                  data-outcome-node={highlight?.node === id || undefined}
                  key={id}
                  style={diagramBox(node.bounds)}
                >
                  <div className="flow-node-heading">
                    <span className="flow-node-icon">
                      <Icon name={node.icon} />
                    </span>
                    <strong>{node.title}</strong>
                  </div>
                  <span className="node-detail">{node.detail}</span>
                  {"caption" in node && (
                    <small
                      className="node-caption"
                      title={
                        id === "postgres"
                          ? "demo_orders.event_id is unique. The receiver reuses the order for the same event."
                          : undefined
                      }
                    >
                      {node.caption}
                    </small>
                  )}
                  {id === "redis" && (
                    <span className="node-queue" data-testid="queue">
                      Queue: {queue}
                    </span>
                  )}
                  {highlight?.node === id && (
                    <span className="flow-outcome-label">
                      {highlight.label}
                    </span>
                  )}
                </div>
              ))}
              <svg
                className="diagram-wires"
                viewBox="0 0 1120 440"
                preserveAspectRatio="none"
                role="img"
                aria-label="Webhook delivery routes between the dashboard, application, database, and queue"
              >
                <defs>
                  {[
                    "mint",
                    "amber",
                    "cyan",
                    "rose",
                    "violet",
                    "selected",
                    "muted",
                    "retry-focus",
                  ].map((tone) => (
                    <marker
                      key={tone}
                      id={"architecture-arrow-" + tone}
                      viewBox="0 0 8 8"
                      refX="8"
                      refY="4"
                      markerWidth="8"
                      markerHeight="8"
                      markerUnits="userSpaceOnUse"
                      orient="auto"
                    >
                      <polygon
                        data-tone={tone}
                        data-selected-arrow={tone === "selected" || undefined}
                        data-muted-arrow={tone === "muted" || undefined}
                        data-retry-arrow={tone === "retry-focus" || undefined}
                        points="0,0 8,4 0,8"
                      />
                    </marker>
                  ))}
                </defs>
                {wires.map(
                  ([
                    edge,
                    { d, from, to, kind, tone, branch, dotted, arrow },
                  ]) => {
                    const active = selectedSet.has(edge);
                    const focus = edgeFocus(edge);
                    const markerTone =
                      focus === "outcome"
                        ? "selected"
                        : focus === "retry"
                          ? "retry-focus"
                          : selected
                            ? "muted"
                            : tone;
                    const visible =
                      !branch || active || animatedEdges.has(edge);
                    return (
                      <path
                        key={edge}
                        id={"architecture-edge-" + edge}
                        className="flow-wire"
                        d={d}
                        data-edge={edge}
                        data-kind={kind}
                        data-from={from.node}
                        data-to={to.node}
                        data-tone={tone}
                        data-branch={branch}
                        data-dotted={dotted}
                        data-visible={visible}
                        data-highlighted={active}
                        data-focus={focus}
                        markerEnd={
                          kind === "external" && visible && arrow !== false
                            ? "url(#architecture-arrow-" + markerTone + ")"
                            : undefined
                        }
                        ref={(path) => {
                          if (path) edges.current.set(edge, path);
                          else edges.current.delete(edge);
                        }}
                      />
                    );
                  },
                )}
                {wires.map(([edge, { label, tone }]) => {
                  if (!label) return null;
                  const width =
                    label.text.length * 5.9 + (label.step ? 34 : 18);
                  return (
                    <g
                      className="wire-pill"
                      key={edge}
                      data-tone={tone}
                      data-active={selectedSet.has(edge)}
                      data-focus={edgeFocus(edge)}
                      transform={"translate(" + label.at.join(" ") + ")"}
                    >
                      {label.description && <title>{label.description}</title>}
                      <rect
                        x={-width / 2}
                        y="-10"
                        width={width}
                        height="20"
                        rx="4"
                      />
                      {label.step && (
                        <g
                          className="wire-step"
                          transform={"translate(" + (12 - width / 2) + ")"}
                        >
                          <circle r="6.5" />
                          <text y="3">{label.step}</text>
                        </g>
                      )}
                      <text x={label.step ? 8 : 0} y="3">
                        {label.text}
                      </text>
                    </g>
                  );
                })}
                {moving.map(({ run }) => (
                  <g
                    key={run.id}
                    className="packet"
                    data-testid="packet"
                    data-run-id={run.id}
                    data-scenario={run.delivery.scenario}
                    style={{ visibility: "hidden" }}
                    ref={(node) => {
                      if (node) particles.current.set(run.id, node);
                      else particles.current.delete(run.id);
                    }}
                  >
                    {moving.length > 1 ||
                    run.delivery.burstIndex != null ||
                    run.delivery.scenario === "burst" ? (
                      <circle r="5" data-kind="orb" />
                    ) : (
                      <>
                        <rect x="-32" y="-10" width="64" height="20" rx="7" />
                        <text y="3">{runLabel(run)}</text>
                      </>
                    )}
                  </g>
                ))}
              </svg>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
