import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { canViewEvent } from "../../auth/roleAccess";
import supabase from "../../config/supabaseClient";
import { formatEventDateTime } from "../../lib/eventDateTime";
import type { EventTypeSlug } from "../../lib/eventTypes";
import {
  eventOverlapsCalendarDay, formatCalendarDate, getChapterDate,
  getChapterWeekStart, shiftCalendarDate,
} from "../../lib/calendarWeek";
import { Badge, Button, Card, SectionHeader } from "../ui";
import EventTagBadges from "./EventTagBadges";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

type WeekEvent = {
  id: string; title: string; start: string; end: string;
  event_type: EventTypeSlug | null; event_tags: EventTypeSlug[] | null;
  visible_to_alum: boolean; visible_to_neophyte: boolean; is_mandatory: boolean;
};

export default function DashboardWeekCalendar({ roles, rolesLoading }: { roles: string[]; rolesLoading: boolean }) {
  const isPhone = usePhoneLayout();
  const [weekStart, setWeekStart] = useState(() => getChapterWeekStart());
  const [result, setResult] = useState<{ week: string; events: WeekEvent[]; error: string | null } | null>(null);
  const [retry, setRetry] = useState(0);
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => shiftCalendarDate(weekStart, index)), [weekStart]);
  const loading = rolesLoading || result?.week !== weekStart;
  const visibleEvents = useMemo(() => (result?.events ?? []).filter(event => canViewEvent(roles, event)), [result, roles]);

  useEffect(() => {
    if (rolesLoading) return;
    let current = true;
    const nextWeek = shiftCalendarDate(weekStart, 7);
    async function loadWeek() {
      const events: WeekEvent[] = [];
      try {
        // Fetch every overlapping event, including one that began last week.
        // Stable ordering makes pagination safe for days with many events.
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await supabase.from("events")
            .select("id,title,start,end,event_type,event_tags,visible_to_alum,visible_to_neophyte,is_mandatory")
            .lt("start", `${nextWeek}T00:00:00`).gt("end", `${weekStart}T00:00:00`)
            .order("start", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 499);
          if (error) throw error;
          if (!current) return;
          events.push(...(data ?? []) as WeekEvent[]);
          if (!data || data.length < 500) break;
        }
        if (current) setResult({ week: weekStart, events, error: null });
      } catch {
        if (current) setResult({ week: weekStart, events: [], error: "Could not load this week's calendar." });
      }
    }
    void loadWeek();
    return () => { current = false; };
  }, [weekStart, rolesLoading, retry]);

  const today = getChapterDate();
  const range = `${formatCalendarDate(weekStart, { month: "short", day: "numeric", year: "numeric" })} – ${formatCalendarDate(days[6], { month: "short", day: "numeric", year: "numeric" })}`;
  return <Card padding={isPhone ? "md" : "lg"} className={isPhone ? "phone-week-agenda" : undefined}>
    <section aria-label="Weekly calendar" aria-busy={loading}>
      <SectionHeader title={isPhone ? "Your week" : "Week at a glance"} description={isPhone ? range : `${range} · America/New_York`}
        actions={<Button to="/app/scheduling" variant={isPhone ? "ghost" : "outline-secondary"} size="sm">{isPhone ? "Calendar →" : "Open calendar"}</Button>} />
      <nav aria-label="Week navigation" className="week-calendar-navigation">
        <Button size="sm" variant="outline-secondary" onClick={() => setWeekStart(shiftCalendarDate(weekStart, -7))}>Previous week</Button>
        <Button size="sm" variant="outline-secondary" onClick={() => setWeekStart(getChapterWeekStart())}>This week</Button>
        <Button size="sm" variant="outline-secondary" onClick={() => setWeekStart(shiftCalendarDate(weekStart, 7))}>Next week</Button>
      </nav>
      <div aria-live="polite">
        {loading ? <p role="status">Loading weekly calendar...</p> : result?.error ?
          <div role="alert" className="alert alert-warning">{result.error} <Button size="sm" variant="outline-secondary" onClick={() => {
            setResult(null); setRetry(value => value + 1);
          }}>Retry</Button></div> : <div className={isPhone ? "phone-week-days" : "week-calendar-grid"}>
            {isPhone && visibleEvents.length === 0 && <p className="text-body-secondary mb-0">No events this week.</p>}
            {days.map(day => {
              const dayEvents = visibleEvents.filter(event => eventOverlapsCalendarDay(event, day));
              if (isPhone && dayEvents.length === 0) return null;
              return <section key={day} aria-label={formatCalendarDate(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                className={isPhone ? "phone-week-day" : `week-calendar-day${day === today ? " week-calendar-day--today" : ""}`}>
                <h3><time dateTime={day}>{formatCalendarDate(day, { weekday: "short", month: "short", day: "numeric" })}</time>
                  {day === today && <Badge variant="info">Today</Badge>}</h3>
                {dayEvents.length === 0 ? <p className="week-calendar-empty">No events</p> : <ul className={isPhone ? "phone-list" : "week-calendar-events"}>
                  {dayEvents.map(event => <li key={event.id}>
                    {isPhone ? <Link className="phone-list-item" to={`/app/scheduling?event=${encodeURIComponent(event.id)}`}>
                      <span><strong>{event.title}</strong>{event.is_mandatory && <Badge variant="warning">Mandatory</Badge>}</span>
                      <span className="text-body-secondary">{event.start.replace(" ", "T").slice(0, 10) < day ? "Continues" : formatEventDateTime(event.start, { hour: "numeric", minute: "2-digit" })}
                        {event.end.replace(" ", "T").slice(0, 10) === day ? ` – ${formatEventDateTime(event.end, { hour: "numeric", minute: "2-digit" })}` : " · overnight"}</span>
                    </Link> : <>
                    <h4>{event.title}</h4>
                    <EventTagBadges eventType={event.event_type} eventTags={event.event_tags} isMandatory={event.is_mandatory} maxTags={1} />
                    <p>{formatEventDateTime(event.start, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} – {formatEventDateTime(event.end, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
                    </>}
                  </li>)}
                </ul>}
              </section>;
            })}
          </div>}
      </div>
    </section>
  </Card>;
}
