import { listEventsSince } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const lastIdHeader = req.headers.get("last-event-id");
  let after = 0;
  if (lastIdHeader) {
    const n = parseInt(lastIdHeader, 10);
    if (Number.isFinite(n)) after = n;
  } else {
    // start from now unless resuming
    try {
      const { queryOne } = await import("@/lib/db");
      const row = await queryOne<{ max: string | null }>(`select max(id) as max from events`);
      after = row?.max ? Number(row.max) : 0;
    } catch {
      after = 0;
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      send(`: connected\n\n`);

      const poll = async () => {
        if (closed) return;
        try {
          const events = await listEventsSince(after, 50);
          for (const ev of events) {
            after = Number(ev.id);
            send(
              `id: ${ev.id}\nevent: ${ev.type}\ndata: ${JSON.stringify({
                id: String(ev.id),
                type: ev.type,
                entity: ev.entity,
                entity_id: ev.entity_id,
                payload: ev.payload,
                created_at: ev.created_at
              })}\n\n`
            );
          }
        } catch {
          /* db hiccup — keep stream alive */
        }
      };

      void poll();
      const interval = setInterval(() => {
        void poll();
      }, 1500);
      const heartbeat = setInterval(() => send(`: heartbeat\n\n`), 15_000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(interval);
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    }
  });
}
