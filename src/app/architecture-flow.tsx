"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { diagram, lanes, nodes, paths } from "./flow-paths";
import type { Edge, Wire } from "./flow-paths";
import { Icon } from "./console-icon";
import { runLabel, terminal } from "./runs";
import type { Run } from "./runs";

interface Packet {
  run: Run;
  route: Edge[];
}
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

export default function ArchitectureFlow({
  selected,
  packets,
  queue,
}: {
  selected: Edge[];
  packets: Packet[];
  queue: string;
}) {
  const [shown, show] = useState(true);
  const reduce = useSyncExternalStore(watchMotion, matchesMotion, serverMotion);
  const edges = useRef(new Map<Edge, SVGPathElement>());
  const particles = useRef(new Map<string, SVGGElement>());
  const progress = useRef(
    new Map<string, { distance: number; route: Edge[]; finishedAt?: number }>(),
  );
  const lengths = useRef(new WeakMap<SVGPathElement, number>());
  const [finished, markFinished] = useState<Set<string>>(() => new Set());
  const moving =
    reduce || !shown ? [] : packets.filter(({ run }) => !finished.has(run.id));

  useEffect(() => {
    if (!moving.length) return;
    let last = performance.now();
    let frame = 0;
    function tick(now: number) {
      const advance = Math.min(now - last, 45) * 0.3;
      last = now;
      const newlyFinished: string[] = [];
      for (const { run, route } of moving) {
        const node = particles.current.get(run.id);
        const state = progress.current.get(run.id) ?? {
          distance: 0,
          route: [],
        };
        // A queue observation can vanish before the next durable attempt is read.
        // Extend the continuous prefix instead of moving a packet back to an earlier step.
        if (state.route.every((edge, index) => edge === route[index]))
          state.route = route;
        const geometry = state.route.flatMap((key) => {
          const path = edges.current.get(key);
          if (!path) return [];
          const length = lengths.current.get(path) ?? path.getTotalLength();
          lengths.current.set(path, length);
          return [{ path, length }];
        });
        if (!node || !geometry.length) continue;
        const total = geometry.reduce((sum, step) => sum + step.length, 0);
        state.distance = Math.min(state.distance + advance, total);
        progress.current.set(run.id, state);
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
            node.style.visibility =
              path.dataset.handoff === "true" ? "hidden" : "visible";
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

  const selectedSet = new Set(selected);
  return (
    <section
      className="panel flow-panel"
      aria-label="Live Architecture Flow"
      data-selected-trace={selected.join(",")}
    >
      <div className="panel-head">
        <div>
          <h2>
            <span className="flow-icon" aria-hidden="true">
              <Icon name="flow" />
            </span>
            Live Architecture Flow
          </h2>
          <span className="flow-stack" aria-hidden="true">
            // Next.js + BullMQ + PostgreSQL + Redis + SSE
          </span>
        </div>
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
            Paths follow recorded events. Packet speed is for readability.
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
                          ? "Orders have unique IDs. Receiver deduplication uses the unique event ID."
                          : undefined
                      }
                    >
                      {node.caption}
                    </small>
                  )}
                  {id === "redis" && (
                    <span className="node-queue">Queue: {queue}</span>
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
                  {["mint", "amber", "cyan", "rose"].map((tone) => (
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
                      <polygon data-tone={tone} points="0,0 8,4 0,8" />
                    </marker>
                  ))}
                </defs>
                {wires.map(([edge, { d, from, to, kind, tone, branch }]) => {
                  const active = selectedSet.has(edge);
                  const visible = kind === "external" && (!branch || active);
                  return (
                    <path
                      key={edge}
                      id={"architecture-edge-" + edge}
                      className="flow-wire"
                      d={d}
                      data-edge={edge}
                      data-kind={kind}
                      data-handoff={
                        edge === "receiptNotify" || edge === "attemptNotify"
                      }
                      data-from={from.node}
                      data-to={to.node}
                      data-tone={tone}
                      data-branch={branch}
                      data-highlighted={active}
                      markerEnd={
                        visible
                          ? "url(#architecture-arrow-" + tone + ")"
                          : undefined
                      }
                      ref={(path) => {
                        if (path) edges.current.set(edge, path);
                        else edges.current.delete(edge);
                      }}
                    />
                  );
                })}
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
                    style={{ visibility: "hidden" }}
                    ref={(node) => {
                      if (node) particles.current.set(run.id, node);
                      else particles.current.delete(run.id);
                    }}
                  >
                    {moving.length > 1 || run.delivery.scenario === "burst" ? (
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
