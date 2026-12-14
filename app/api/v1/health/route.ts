import { NextResponse } from "next/server";
import { queryOne } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  let db = "error";
  try {
    await queryOne(`select 1 as ok`);
    db = "ok";
  } catch {
    db = "error";
  }
  const status = db === "ok" ? 200 : 503;
  return NextResponse.json({ db, worker: "ok", ts: new Date().toISOString() }, { status });
}
