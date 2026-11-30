import { prisma } from "@/lib/db";
import { parseIcsEvents } from "@/lib/ics";
// Same SSRF guard as connecting a feed: DNS + redirect re-validation.
import { safeFetchFeed } from "@/lib/feed-guard";

/** Events kept per feed on each refresh, as before. */
const MAX_EVENTS_PER_FEED = 500;

/**
 * Re-read every subscribed iCal feed of one workspace and upsert its events.
 *
 * Shared by the signed-in "refresh" button (`refreshCalendarFeedsAction`,
 * which checks the caller's role first) and the scheduled
 * `/api/cron/calendars` route. This module is deliberately not a
 * `"use server"` file, so it is never exposed as a client-callable action.
 * A feed that fails to load is skipped; the others still refresh.
 */
export async function refreshWorkspaceCalendarFeeds(
  workspaceId: string,
): Promise<{ refreshed: number; feeds: number; failed: number }> {
  const feeds = await prisma.calendarFeed.findMany({
    where: { workspaceId },
    select: { id: true, icsUrl: true },
  });

  let refreshed = 0;
  let failed = 0;
  for (const feed of feeds) {
    const response = await safeFetchFeed(feed.icsUrl, {
      headers: { accept: "text/calendar, text/plain;q=0.9, */*;q=0.5" },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!response?.ok) {
      failed += 1;
      continue;
    }
    const events = parseIcsEvents(await response.text()).slice(0, MAX_EVENTS_PER_FEED);
    for (const event of events) {
      await prisma.calendarEvent.upsert({
        where: { workspaceId_uid: { workspaceId, uid: event.uid } },
        create: {
          workspaceId,
          feedId: feed.id,
          uid: event.uid,
          title: event.title,
          start: event.start,
          end: event.end,
          allDay: event.allDay,
          location: event.location,
          url: event.url,
        },
        update: {
          title: event.title,
          start: event.start,
          end: event.end,
          allDay: event.allDay,
          location: event.location,
          url: event.url,
        },
      });
      refreshed += 1;
    }
  }
  return { refreshed, feeds: feeds.length, failed };
}

/** Refresh every workspace that has at least one subscribed feed. */
export async function refreshAllCalendarFeeds(): Promise<{
  workspaces: number;
  feeds: number;
  refreshed: number;
  failed: number;
}> {
  const rows = await prisma.calendarFeed.findMany({
    distinct: ["workspaceId"],
    select: { workspaceId: true },
  });
  const total = { workspaces: rows.length, feeds: 0, refreshed: 0, failed: 0 };
  for (const { workspaceId } of rows) {
    const r = await refreshWorkspaceCalendarFeeds(workspaceId);
    total.feeds += r.feeds;
    total.refreshed += r.refreshed;
    total.failed += r.failed;
  }
  return total;
}
