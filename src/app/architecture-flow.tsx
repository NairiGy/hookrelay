"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { nodes, paths } from "./flow-paths";
import type { Edge } from "./flow-paths";
import { runLabel, terminal } from "./runs";
import type { Run } from "./runs";

interface Packet {
  run: Run;
  route: Edge[];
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
}: {
  selected: Edge[];
  packets: Packet[];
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

  const selectedSet = new Set(selected);
  return (
    <section
      className="panel flow-panel"
      aria-label="Live Architecture Flow"
      data-selected-trace={selected.join(",")}
    >
      <div className="panel-head">
        <div>
          <p className="kicker">System topology</p>
          <h2>Live Architecture Flow</h2>
        </div>
        <button
          type="button"
          className="compact"
          aria-controls="architecture-diagram"
          aria-expanded={shown}
          onClick={() => show(!shown)}
        >
          {shown ? "Hide flow" : "Show flow"}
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
            <svg
              viewBox="0 0 912 282"
              role="img"
              aria-label="Browser, Next.js API, PostgreSQL, Redis, BullMQ worker, receiver and SSE connections"
            >
              <defs>
                <pattern
                  id="grid"
                  width="12"
                  height="12"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="2" cy="2" r=".7" />
                </pattern>
              </defs>
              <rect width="912" height="282" fill="url(#grid)" />
              {nodes.map(({ center: [x, y], title }) => (
                <rect
                  key={title}
                  className="flow-node"
                  x={x - 61}
                  y={y - 26}
                  width="122"
                  height="49"
                  rx="8"
                />
              ))}
              {(Object.keys(paths) as Edge[]).map((edge) => {
                const { d, label, at } = paths[edge];
                return (
                  <g key={edge} className="edge-group">
                    <path
                      id={"architecture-edge-" + edge}
                      d={d}
                      data-edge={edge}
                      data-highlighted={selectedSet.has(edge)}
                      ref={(path) => {
                        if (path) edges.current.set(edge, path);
                        else edges.current.delete(edge);
                      }}
                    />
                    <text x={at[0]} y={at[1]}>
                      {label}
                    </text>
                  </g>
                );
              })}
              {nodes.map(({ center: [x, y], title, sub }) => (
                <g className="node-label" key={title}>
                  <text x={x} y={y - 9}>
                    {title}
                  </text>
                  <text x={x} y={y + 12}>
                    {sub}
                  </text>
                </g>
              ))}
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
        </>
      )}
    </section>
  );
}
