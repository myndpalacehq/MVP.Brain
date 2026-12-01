import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { rateLimit } from "@/lib/api-guard";
import { guardOpsSecret } from "@/lib/ops-guard";
import { refreshAllCalendarFeeds } from "@/server/calendar-refresh";

export const runtime = "nodejs";

/**
 * Calendar-refresh cron: re-reads every subscribed iCal feed in every
 * workspace and upserts its events, exactly what the "refresh" button on the
 * sidebar's Meetings tab does for one workspace. Point a scheduler (cron,
 * launchd, Task Scheduler) at it every 15 minutes or so.
 *
 * Guard: the same fail-closed `CRON_SECRET` + `x-cron-secret` handshake and
 * `rateLimit(…, "cron", 12, 60_000)` the other cron routes use; 503 when the
 * secret is unset, 429 over the limit, 401 on a mismatch.
 *
 * The response carries counts only, never feed addresses: an iCal address is
 * the private key to someone's calendar.
 */
async function handle(request: Request) {
  const gate = guardOpsSecret(request, {
    secret: process.env.CRON_SECRET,
    limit: () => rateLimit(request, "cron", 12, 60_000),
  });
  if (!gate.ok) return gate.response;

  const result = await refreshAllCalendarFeeds();
  if (result.refreshed > 0) revalidatePath("/w", "layout");
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
