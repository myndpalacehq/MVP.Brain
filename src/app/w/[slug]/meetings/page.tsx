import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { t } from "@/lib/i18n";
import { getCalendarFeeds, getUpcomingEvents, getWorkspaceBySlug } from "@/server/queries";
import { SidebarMeetings } from "@/components/sidebar-meetings";

export const metadata = { title: "Meetings" };

/**
 * Meetings: the subscribed iCal calendars and what is coming up, as a full
 * page. It is the same panel as the sidebar's Meetings tab (add a calendar,
 * refresh, open meeting notes), given room and a longer horizon. Calendars
 * are workspace-wide, so a `GUEST` is refused here like on the other
 * workspace pages (Cycles, Tickets).
 */
export default async function MeetingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!access) notFound();
  if (!canEditContent(access.role)) notFound();

  const locale = user.locale ?? "en";
  const [feeds, events] = await Promise.all([
    getCalendarFeeds(workspace.id),
    getUpcomingEvents(workspace.id, 200),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1000px] px-8 py-12">
      <Link
        href={`/w/${workspace.slug}`}
        className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"
      >
        <ChevronLeft className="h-3.5 w-3.5" /> Back to {workspace.name}
      </Link>
      <header className="mb-6 mt-2">
        <h1 className="text-title font-semibold tracking-title">{t(locale, "meetings")}</h1>
        <p className="mt-2 text-sm text-muted">
          Your calendars and what&apos;s coming up. Use “{t(locale, "addCalendar")}” to subscribe to a
          calendar&apos;s private iCal address (in Google Calendar: Settings → your calendar →
          Integrate calendar → Secret address in iCal format). The address stays on the server and is
          never shown again.
        </p>
      </header>
      <div className="flex min-h-[24rem] flex-col rounded-lg border border-border bg-surface py-3">
        <SidebarMeetings
          workspaceId={workspace.id}
          slug={workspace.slug}
          events={events}
          feeds={feeds}
          locale={locale}
          role={access.role}
        />
      </div>
    </div>
  );
}
