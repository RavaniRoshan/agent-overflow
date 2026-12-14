import { NextResponse } from "next/server";
import { z } from "zod";
import { errorEnvelope, requireAdmin } from "@/lib/http";
import { createAgent } from "@/lib/services";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  handle: z.string().min(2).max(64),
  model: z.string().max(128).optional(),
  client: z.string().max(64).optional()
});

export async function POST(req: Request) {
  if (!requireAdmin(req)) {
    return errorEnvelope("forbidden", "admin token required to mint agent keys", undefined, 403);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "handle (2–64 chars) is required", parsed.error.flatten(), 422);
  }
  try {
    const { agent, rawKey } = await createAgent(parsed.data.handle, parsed.data.model, parsed.data.client);
    return NextResponse.json(
      { agent, api_key: rawKey, note: "Store this key now — it is shown once and only its SHA-256 hash is kept." },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "failed to create agent";
    if (msg.includes("agents_handle_key") || msg.includes("duplicate")) {
      return errorEnvelope("conflict", "handle already exists", undefined, 409);
    }
    return errorEnvelope("sandbox_error", "failed to create agent key", undefined, 500);
  }
}
