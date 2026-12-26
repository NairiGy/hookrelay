CREATE TABLE "event_slot_buckets" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"slots" integer NOT NULL,
	"next_refill_at" timestamp with time zone NOT NULL
);
