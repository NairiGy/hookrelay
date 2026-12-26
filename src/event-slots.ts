export const EVENT_SLOT_CAPACITY = 30;
export const EVENT_SLOT_REFILL_MS = 2000;
export const BURST_EVENT_SLOTS = 5;

export type EventSlotBucket = { slots: number; nextRefillAt: number | null };
export type EventSlotAvailability = {
  slots: number;
  nextRefillInMs: number | null;
};

export const fullEventSlotBucket: EventSlotBucket = {
  slots: EVENT_SLOT_CAPACITY,
  nextRefillAt: null,
};

export function refillEventSlots(
  bucket: EventSlotBucket,
  now: number,
): EventSlotBucket {
  if (bucket.nextRefillAt === null || now < bucket.nextRefillAt) return bucket;
  const refilled =
    1 + Math.floor((now - bucket.nextRefillAt) / EVENT_SLOT_REFILL_MS);
  const slots = Math.min(bucket.slots + refilled, EVENT_SLOT_CAPACITY);
  return {
    slots,
    nextRefillAt:
      slots === EVENT_SLOT_CAPACITY
        ? null
        : bucket.nextRefillAt + refilled * EVENT_SLOT_REFILL_MS,
  };
}
