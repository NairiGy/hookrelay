import type { ReactNode } from "react";

const shapes = {
  activity: <path d="M22 12h-4l-3 9-6-18-3 9H2" />,
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="13" rx="2" />
      <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 22c5-2 8-5.5 8-10V5l-8-3-8 3v7c0 4.5 3 8 8 10Z" />
      <path d="M12 8v4m0 4h.01" />
    </>
  ),
  zap: <path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z" />,
  replay: (
    <>
      <path d="M3 11a9 9 0 1 1 2.7 7M3 5v6h6" />
    </>
  ),
  play: <path d="m8 4 12 8-12 8Z" />,
  pause: <path d="M9 5v14m6-14v14" />,
  radio: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M16.2 7.8a6 6 0 0 1 0 8.4m-8.4 0a6 6 0 0 1 0-8.4m11.3-2.9a10 10 0 0 1 0 14.2m-14.2 0a10 10 0 0 1 0-14.2" />
    </>
  ),
  flow: (
    <>
      <rect x="3" y="3" width="5" height="5" rx="1" />
      <rect x="16" y="16" width="5" height="5" rx="1" />
      <rect x="3" y="16" width="5" height="5" rx="1" />
      <path d="M5.5 8v8m0-4h13v4" />
    </>
  ),
  next: (
    <text
      x="12"
      y="18"
      textAnchor="middle"
      fill="currentColor"
      stroke="none"
      fontSize="18"
      fontFamily="system-ui, sans-serif"
      fontWeight="800"
    >
      N
    </text>
  ),
  cog: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2h2l.6 2.4 1.8.8 2.2-1.3 1.5 1.5-1.3 2.2.8 1.8 2.4.6v3l-2.4.6-.8 1.8 1.3 2.2-1.5 1.5-2.2-1.3-1.8.8-.6 2.4h-3l-.6-2.4-1.8-.8-2.2 1.3-1.5-1.5 1.3-2.2-.8-1.8L2 13v-3l2.4-.6.8-1.8-1.3-2.2 1.5-1.5 2.2 1.3 1.8-.8L10 2h2Z" />
    </>
  ),
  shieldCheck: (
    <>
      <path d="M12 22c5-2 8-5.5 8-10V5l-8-3-8 3v7c0 4.5 3 8 8 10Z" />
      <path d="m8.5 12 2.3 2.3 4.7-5" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M8 21h8m-4-4v4" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0" />
    </>
  ),
  layers: <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />,
  chevron: <path d="m6 9 6 6 6-6" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="console-icon"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes[name]}
    </svg>
  );
}
