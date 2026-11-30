import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

/**
 * Calendar-refresh cron. Only the transport edges are mocked (`@/lib/db`,
 * the guarded feed fetch, `next/cache`); the secret guard, rate limiter,
 * iCal parser and response shaping run for real.
 */

const db = vi.hoisted(() => ({
  feedFindMany: vi.fn(),
  eventUpsert: vi.fn(),
}));
const fetchFeed = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({
  prisma: {
    calendarFeed: { findMany: db.feedFindMany },
    calendarEvent: { upsert: db.eventUpsert },
  },
}));
vi.mock("@/lib/feed-guard", () => ({ safeFetchFeed: fetchFeed }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:evt-1@example.test",
  "DTSTART:20261201T100000Z",
  "DTEND:20261201T110000Z",
  "SUMMARY:Planning call",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:evt-2@example.test",
  "DTSTART;VALUE=DATE:20261202",
  "SUMMARY:Boat show",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const SECRET_URL = "https://calendar.example.test/private-abc123/basic.ics";

function req(secret?: string) {
  return new Request("http://localhost/api/cron/calendars", {
    method: "POST",
    headers: secret ? { "x-cron-secret": secret } : {},
  });
}

describe("/api/cron/calendars", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("CRON_SECRET", "test-secret");
    db.feedFindMany.mockReset();
    db.eventUpsert.mockReset().mockResolvedValue({});
    fetchFeed.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("fails closed (503) when CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const { POST } = await import("./route");
    const res = await POST(req("anything"));
    expect(res.status).toBe(503);
    expect(db.feedFindMany).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret (401) without touching feeds", async () => {
    const { POST } = await import("./route");
    const res = await POST(req("wrong"));
    expect(res.status).toBe(401);
    expect(db.feedFindMany).not.toHaveBeenCalled();
  });

  it("refreshes every workspace's feeds and returns counts only", async () => {
    db.feedFindMany.mockImplementation(async (args: { distinct?: string[]; where?: { workspaceId: string } }) =>
      args.distinct ? [{ workspaceId: "ws1" }] : [{ id: "feed1", icsUrl: SECRET_URL }],
    );
    fetchFeed.mockResolvedValue(new Response(ICS, { status: 200 }));
    const { POST } = await import("./route");
    const res = await POST(req("test-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, workspaces: 1, feeds: 1, refreshed: 2, failed: 0 });
    expect(JSON.stringify(body)).not.toContain("private-abc123");
    expect(db.eventUpsert).toHaveBeenCalledTimes(2);
    expect(db.eventUpsert.mock.calls[0][0].where).toEqual({
      workspaceId_uid: { workspaceId: "ws1", uid: "evt-1@example.test" },
    });
  });

  it("skips a feed that fails to load and still refreshes the rest", async () => {
    db.feedFindMany.mockImplementation(async (args: { distinct?: string[] }) =>
      args.distinct
        ? [{ workspaceId: "ws1" }]
        : [
            { id: "bad", icsUrl: "https://calendar.example.test/bad.ics" },
            { id: "good", icsUrl: SECRET_URL },
          ],
    );
    fetchFeed
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(new Response(ICS, { status: 200 }));
    const { POST } = await import("./route");
    const body = await (await POST(req("test-secret"))).json();
    expect(body).toMatchObject({ feeds: 2, refreshed: 2, failed: 1 });
  });
});
