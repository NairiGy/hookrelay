import { failure, session } from "../../../server/http";
import { service } from "../../../server/service";

export async function GET(request: Request) {
  const owner = await session(false);
  if (!owner) return failure("No demo session", 404);
  const engine = service();
  const encoder = new TextEncoder();
  let cleanup: (() => void) | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let ended = false;
      const send = (line: string) => {
        if (!ended && (controller.desiredSize ?? 0) > 0)
          controller.enqueue(encoder.encode(line));
      };
      const unsubscribe = engine.subscribe(owner, (runId) =>
        send("event: update\ndata: " + JSON.stringify({ runId }) + "\n\n"),
      );
      const heartbeat = setInterval(() => send(": heartbeat\n\n"), 15000);
      const stop = () => {
        if (ended) return;
        cleanup?.();
        controller.close();
      };
      cleanup = () => {
        ended = true;
        clearInterval(heartbeat);
        unsubscribe();
        request.signal.removeEventListener("abort", stop);
      };
      request.signal.addEventListener("abort", stop, { once: true });
      if (request.signal.aborted) stop();
      else send("retry: 1500\n\n");
    },
    cancel() {
      cleanup?.();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
