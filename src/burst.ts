export const burstSteps = [
  { scenario: "normal", delayMs: 0 },
  { scenario: "duplicate", delayMs: 140 },
  { scenario: "normal", delayMs: 310 },
  { scenario: "retry-timeout", delayMs: 460 },
  { scenario: "normal", delayMs: 690 },
] as const;

export const BURST_EVENT_SLOTS = burstSteps.length;
