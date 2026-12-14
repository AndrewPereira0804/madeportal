import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import supabase from "../../config/supabaseClient";
import {
  canManageCalendarWindows as canManageRoleCalendarWindows,
  canManageEvents as canManageRoleEvents,
  canViewEvent,
} from "../../auth/roleAccess";
import useRoles from "../../auth/useRoles";
import EventTagBadges from "../../components/events/EventTagBadges";
import { Badge, Button, Card, EmptyState, Input, PageHeader, SectionHeader, Select } from "../../components/ui";
import { usePhoneLayout } from "../../lib/usePhoneLayout";
import { normalizeAlumniEventDetails } from "../../lib/alumniEvents";
import { normalizeCommunityServiceEventDetails } from "../../lib/communityServiceEvents";
import { compareEventDateTimes, eventDateTimeToInstant, formatEventDateTime, toCurrentEventTimestamp, toEventDateTimeInputValue } from "../../lib/eventDateTime";
import { downloadCalendarExport, type CalendarExportEvent } from "../../lib/calendarExport";
import {
  eventTypeOptions,
  eventHasTag,
  getEventTypeClassName,
  getEventTagsLabel,
  type EventTypeSlug,
} from "../../lib/eventTypes";
import { normalizeFormalEventDetails } from "../../lib/formalEvents";
import { normalizePartyEventDetails } from "../../lib/partyEvents";
import { normalizeProfessionalDevelopmentEventDetails } from "../../lib/professionalDevelopmentEvents";

type CalendarWindow = {
  id: string;
  label: string;
  start: string;
  end: string;
};

type CalendarWindowDraft = {
  name: string;
  start: string;
  end: string;
};

type EventRow = {
  id: string;
  created_at: string;
  title: string;
  description: string | null;
  event_type: EventTypeSlug | null;
  event_tags: EventTypeSlug[] | null;
  details: unknown;
  start: string;
  end: string;
  created_by: string;
  visible_to_alum: boolean;
  visible_to_neophyte: boolean;
  is_mandatory: boolean;
};

type CalendarDisplayMode = "agenda" | "calendar";
type EventTypeFilter = "all" | EventTypeSlug;

type AgendaGroup = {
  key: string;
  title: string;
  emptyMessage: string;
  events: EventRow[];
};

const calendarWindowSelectColumns = "id, start, end, name";
const eventInstants = new WeakMap<EventRow, { start: number; end: number }>();

function eventInstantMs(value: string) {
  return eventDateTimeToInstant(value)?.getTime() ?? Number.NaN;
}

function getEventInstants(event: EventRow) {
  let instants = eventInstants.get(event);
  if (!instants) {
    instants = { start: eventInstantMs(event.start), end: eventInstantMs(event.end) };
    eventInstants.set(event, instants);
  }
  return instants;
}

function chapterToday() {
  return toCalendarDate(toCurrentEventTimestamp().slice(0, 10));
}

function chapterDayStartMs(day: Date) {
  return eventInstantMs(`${toDateKey(day)}T00:00:00`);
}

async function fetchCalendarEvents() {
  const events: EventRow[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from("events")
      .select("id, created_at, title, description, event_type, event_tags, details, start, end, created_by, visible_to_alum, visible_to_neophyte, is_mandatory")
      .order("start", { ascending: true }).order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    events.push(...(data ?? []) as EventRow[]);
    if ((data?.length ?? 0) < pageSize) return { data: events, error: null };
  }
}

function toCalendarExportEvent(event: EventRow): CalendarExportEvent {
  const location = event.event_type === "community_service"
    ? normalizeCommunityServiceEventDetails(event.details).location
    : event.event_type === "alumni_event" ? normalizeAlumniEventDetails(event.details).location : null;
  return { id: event.id, title: event.title, description: event.description, start: event.start, end: event.end,
    is_mandatory: event.is_mandatory, location };
}

function getEmptyCalendarWindowDraft(): CalendarWindowDraft {
  return {
    name: "",
    start: "",
    end: "",
  };
}

function normalizeCalendarRow(row: Record<string, unknown>): CalendarWindow | null {
  const id = typeof row.id === "string" || typeof row.id === "number" ? String(row.id) : null;
  const start = typeof row.start === "string" ? row.start : null;
  const end = typeof row.end === "string" ? row.end : null;
  const labelCandidate = typeof row.name === "string" ? row.name : typeof row.title === "string" ? row.title : null;

  if (!id || !start || !end || !labelCandidate) {
    return null;
  }

  return {
    id,
    label: labelCandidate,
    start,
    end,
  };
}

function sortCalendarWindows(windows: CalendarWindow[]) {
  return [...windows].sort((a, b) => toWindowTimestamp(a.start, false) - toWindowTimestamp(b.start, false));
}

function toWindowTimestamp(value: string, endOfDay: boolean) {
  const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return eventInstantMs(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00"}`);
  }

  return eventInstantMs(value);
}

function getWindowsForEvent(event: EventRow, windows: CalendarWindow[]) {
  const { start: eventStart, end: eventEnd } = getEventInstants(event);

  return windows.filter((window) => {
    const start = toWindowTimestamp(window.start, false);
    const end = toWindowTimestamp(window.end, true);

    return eventStart <= end && eventEnd > start;
  });
}

function toDayStart(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function toDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildMonthGrid(monthDate: Date) {
  const firstOfMonth = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const start = new Date(firstOfMonth);
  start.setDate(firstOfMonth.getDate() - firstOfMonth.getDay());

  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

function eventIntersectsRange(event: EventRow, rangeStart: number, rangeEnd: number) {
  const { start: eventStart, end: eventEnd } = getEventInstants(event);

  return eventStart <= rangeEnd && eventEnd > rangeStart;
}

function formatMonthHeading(date: Date) {
  return date.toLocaleString("en-US", { month: "long", year: "numeric" });
}

function formatDayHeading(dateKey: string) {
  return toCalendarDate(dateKey).toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatEventTime(event: EventRow, day: Date) {
  const dayStart = chapterDayStartMs(day);
  const eventStart = getEventInstants(event).start;

  if (eventStart < dayStart) {
    return "Continues";
  }

  return formatEventDateTime(event.start, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function getEventDescription(event: EventRow) {
  const description = event.description?.trim();
  return description ? description : null;
}

function isSameEventDay(event: EventRow) {
  const start = toEventDateTimeInputValue(event.start);
  const end = toEventDateTimeInputValue(event.end);
  return Boolean(start && end && start.slice(0, 10) === end.slice(0, 10));
}

function formatAgendaDate(event: EventRow, options: Intl.DateTimeFormatOptions = {
  weekday: "long",
  month: "long",
  day: "numeric",
}) {
  return formatEventDateTime(event.start, options);
}

function formatAgendaTimeRange(event: EventRow) {
  if (isSameEventDay(event)) {
    return `${formatEventDateTime(event.start, {
      hour: "numeric",
      minute: "2-digit",
    })} to ${formatEventDateTime(event.end, {
      hour: "numeric",
      minute: "2-digit",
    })}`;
  }

  return `${formatEventDateTime(event.start)} to ${formatEventDateTime(event.end)}`;
}

function getUpcomingEvents(events: EventRow[], now: Date) {
  const nowMs = now.getTime();

  return events
    .filter((event) => getEventInstants(event).end > nowMs)
    .sort((a, b) => compareEventDateTimes(a.start, b.start));
}

function getAgendaGroups(events: EventRow[], now: Date): AgendaGroup[] {
  const nowMs = now.getTime();
  const todayStart = toCalendarDate(toCurrentEventTimestamp(now).slice(0, 10));
  const todayEnd = chapterDayStartMs(addDays(todayStart, 1)) - 1;
  const tomorrowStart = addDays(todayStart, 1);
  const weekEnd = chapterDayStartMs(addDays(todayStart, 7 - todayStart.getDay())) - 1;
  const todayEvents: EventRow[] = [];
  const weekEvents: EventRow[] = [];
  const upcomingEvents: EventRow[] = [];

  for (const event of events) {
    if (eventIntersectsRange(event, nowMs, todayEnd)) {
      todayEvents.push(event);
    } else if (
      chapterDayStartMs(tomorrowStart) <= weekEnd &&
      eventIntersectsRange(event, chapterDayStartMs(tomorrowStart), weekEnd)
    ) {
      weekEvents.push(event);
    } else {
      upcomingEvents.push(event);
    }
  }

  return [
    {
      key: "today",
      title: "Today",
      emptyMessage: "No more visible events today.",
      events: todayEvents,
    },
    {
      key: "this-week",
      title: "This week",
      emptyMessage: "No visible events later this week.",
      events: weekEvents,
    },
    {
      key: "upcoming",
      title: "Upcoming",
      emptyMessage: "No later visible events.",
      events: upcomingEvents,
    },
  ];
}

function toCalendarDate(value: string) {
  const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
  if (dateOnlyPattern.test(value)) {
    return new Date(`${value}T00:00:00`);
  }

  return new Date(value);
}

function isDayWithinWindow(day: Date, window: CalendarWindow) {
  const dayStart = toDayStart(day).getTime();
  const start = toDayStart(toCalendarDate(window.start)).getTime();
  const end = toDayStart(toCalendarDate(window.end)).getTime();
  return dayStart >= start && dayStart <= end;
}

function getAudienceLabels(event: EventRow) {
  const labels = ["Brothers"];

  if (eventHasTag(event.event_tags, "alumni_event", event.event_type) || event.visible_to_alum) {
    labels.push("Alumni");
  }

  if (event.visible_to_neophyte) {
    labels.push("Neophytes");
  }

  return labels;
}

function EventAudienceMeta({ event }: { event: EventRow }) {
  return <span className="event-audience-meta">Audience: {getAudienceLabels(event).join(", ")}</span>;
}

function EventWindowMeta({ windows }: { windows: CalendarWindow[] }) {
  if (windows.length === 0) {
    return (
      <span className="event-window-meta" title="Outside configured school windows">
        Off-window
      </span>
    );
  }

  return <span className="event-window-meta">{windows.map((window) => window.label).join(", ")}</span>;
}

function EventTypePublicDetails({ event }: { event: EventRow }) {
  if (event.event_type === "party") {
    const details = normalizePartyEventDetails(event.details);

    return (
      <div className="event-public-details">
        <p>
          <strong>Theme:</strong> {details.theme || "Not set"}
        </p>
        <p>
          <strong>Invite list:</strong>{" "}
          {details.inviteListUrl ? (
            <a href={details.inviteListUrl} target="_blank" rel="noreferrer">
              Google Sheets
            </a>
          ) : (
            "Not set"
          )}
        </p>
      </div>
    );
  }

  if (event.event_type === "formal") {
    const details = normalizeFormalEventDetails(event.details);

    return (
      <div className="event-public-details">
        <p>
          <strong>Theme:</strong> {details.theme || "Not set"}
        </p>
      </div>
    );
  }

  if (event.event_type === "community_service") {
    const details = normalizeCommunityServiceEventDetails(event.details);

    return (
      <div className="event-public-details">
        <p>
          <strong>Organization:</strong> {details.organization || "Not set"}
        </p>
        <p>
          <strong>Location:</strong> {details.location || "Not set"}
        </p>
      </div>
    );
  }

  if (event.event_type === "professional_development") {
    const details = normalizeProfessionalDevelopmentEventDetails(event.details);

    if (!details.speaker) {
      return null;
    }

    return (
      <div className="event-public-details">
        <p>
          <strong>Speaker:</strong> {details.speaker}
        </p>
      </div>
    );
  }

  if (event.event_type === "alumni_event") {
    const details = normalizeAlumniEventDetails(event.details);

    return (
      <div className="event-public-details">
        <p>
          <strong>Location:</strong> {details.location || "Not set"}
        </p>
      </div>
    );
  }

  return null;
}

function AgendaEventCard({
  event,
  windows,
  isExpanded,
  onToggle,
  detailIdPrefix,
  onExport,
  variant = "standard",
}: {
  event: EventRow;
  windows: CalendarWindow[];
  isExpanded: boolean;
  onToggle: (eventId: string) => void;
  detailIdPrefix: string;
  onExport: (event: EventRow) => void;
  variant?: "standard" | "next-up";
}) {
  const isPhone = usePhoneLayout();
  const matchingWindows = getWindowsForEvent(event, windows);
  const description = getEventDescription(event);
  const detailsId = `${detailIdPrefix}-${event.id}`;
  const isNextUp = variant === "next-up";

  return (
    <article
      className={`agenda-event-card ${isPhone ? "phone-calendar-event" : ""} ${isNextUp ? "agenda-event-card--next-up" : ""} ${isExpanded ? "is-expanded" : ""}`}
    >
      <button
        type="button"
        className="agenda-event-button"
        aria-expanded={isExpanded}
        aria-controls={detailsId}
        onClick={() => onToggle(event.id)}
      >
        {isPhone ? <span className="phone-event-summary">
          <span className="phone-event-heading"><strong>{event.title}</strong>{event.is_mandatory && <Badge variant="warning">Mandatory</Badge>}</span>
          <span className="phone-event-time">{formatAgendaTimeRange(event)}</span>
          <span className="phone-event-open">{isExpanded ? "Hide details" : "Details →"}</span>
        </span> : <><span className="agenda-event-date">
          <span>{formatAgendaDate(event, { weekday: "short" })}</span>
          <strong>{formatAgendaDate(event, { month: "short", day: "numeric" })}</strong>
        </span>
        <span className="agenda-event-body">
          {isNextUp && <span className="agenda-event-kicker">Next Up</span>}
          <span className="agenda-event-heading">
            <span className="agenda-event-title">{event.title}</span>
            <EventTagBadges eventTags={event.event_tags} eventType={event.event_type} isMandatory={event.is_mandatory} />
          </span>
          <span className="agenda-event-date-line">{formatAgendaDate(event)}</span>
          <span className="agenda-event-time">{formatAgendaTimeRange(event)}</span>
          {description && <span className="agenda-event-description">{description}</span>}
          <span className="agenda-event-footer">
            <span className="agenda-event-meta">
              <EventAudienceMeta event={event} />
              <EventWindowMeta windows={matchingWindows} />
            </span>
            <span className="agenda-event-open-label">{isExpanded ? "Hide details" : "View details"}</span>
          </span>
        </span></>}
      </button>

      {isExpanded && (
        <div id={detailsId} className="agenda-event-expanded">
          {isPhone && <div className="mb-2"><EventTagBadges eventTags={event.event_tags} eventType={event.event_type} /></div>}
          {description && <p className="mb-1">{description}</p>}
          <p className="mb-1">
            <strong>Starts:</strong> {formatEventDateTime(event.start)}
          </p>
          <p className="mb-1">
            <strong>Ends:</strong> {formatEventDateTime(event.end)}
          </p>
          <EventTypePublicDetails event={event} />
          <Button className="my-2" size="sm" variant="outline-secondary"
            aria-label={`Add ${event.title} to calendar (.ics)`} onClick={() => onExport(event)}>
            Add to calendar (.ics)
          </Button>
          <p className="mb-0 text-body-secondary">
            <strong>Schedule windows:</strong>{" "}
            {matchingWindows.length > 0
              ? matchingWindows.map((window) => window.label).join(", ")
              : "Outside configured school windows"}
          </p>
        </div>
      )}
    </article>
  );
}

export default function Scheduling() {
  const isPhone = usePhoneLayout();
  const [params, setParams] = useSearchParams();
  const { roles, loading: rolesLoading } = useRoles();
  const [agendaNow] = useState(() => new Date());
  const [events, setEvents] = useState<EventRow[]>([]);
  const [windows, setWindows] = useState<CalendarWindow[]>([]);
  const [windowDraft, setWindowDraft] = useState<CalendarWindowDraft>(() => getEmptyCalendarWindowDraft());
  const [editingWindowId, setEditingWindowId] = useState<string | null>(null);
  const [savingWindow, setSavingWindow] = useState(false);
  const [deletingWindowId, setDeletingWindowId] = useState<string | null>(null);
  const [windowNotice, setWindowNotice] = useState<string | null>(null);
  const [windowErrorMessage, setWindowErrorMessage] = useState<string | null>(null);
  const [calendarWindowsExpanded, setCalendarWindowsExpanded] = useState(false);
  const [selectedWindowId, setSelectedWindowId] = useState<string>("all");
  const [selectedEventType, setSelectedEventType] = useState<EventTypeFilter>("all");
  const [desktopDisplayMode, setDisplayMode] = useState<CalendarDisplayMode>("agenda");
  const displayMode = isPhone ? "agenda" : desktopDisplayMode;
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const today = chapterToday();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [expandedEventIds, setExpandedEventIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const canManageEvents = useMemo(() => canManageRoleEvents(roles), [roles]);
  const canManageCalendarWindows = useMemo(() => canManageRoleCalendarWindows(roles), [roles]);

  useEffect(() => {
    let current = true;
    async function fetchCalendarData() {
      setLoading(true);
      setErrorMessage(null);

      const [windowResult, eventResult] = await Promise.all([
        supabase.from("calendars").select(calendarWindowSelectColumns).order("start", { ascending: true }),
        fetchCalendarEvents(),
      ]);
      if (!current) return;

      if (windowResult.error) {
        setErrorMessage(`Could not load school schedule windows: ${windowResult.error.message}`);
      } else {
        const parsedWindows = (windowResult.data ?? [])
          .map((row) => normalizeCalendarRow(row as Record<string, unknown>))
          .filter((row): row is CalendarWindow => row !== null)
          .sort((a, b) => toWindowTimestamp(a.start, false) - toWindowTimestamp(b.start, false));

        setWindows(parsedWindows);
      }

      if (eventResult.error) {
        setEvents([]);
        setErrorMessage((current) => current ?? `Could not load events: ${eventResult.error.message}`);
      } else {
        setEvents((eventResult.data ?? []) as EventRow[]);
      }

      setLoading(false);
    }

    void fetchCalendarData().catch(() => {
      if (!current) return;
      setErrorMessage("Could not load the calendar. Please reload to try again.");
      setEvents([]);
      setLoading(false);
    });
    return () => { current = false; };
  }, []);

  const visibleEvents = useMemo(() => {
    return events
      .filter((event) => canViewEvent(roles, event))
      .sort((a, b) => compareEventDateTimes(a.start, b.start));
  }, [events, roles]);

  const filteredEvents = useMemo(() => {
    return visibleEvents
      .filter((event) => {
        if (selectedWindowId === "all") return true;
        const matchingWindows = getWindowsForEvent(event, windows);
        return matchingWindows.some((window) => window.id === selectedWindowId);
      })
      .filter((event) => selectedEventType === "all" || eventHasTag(event.event_tags, selectedEventType, event.event_type))
      .sort((a, b) => compareEventDateTimes(a.start, b.start));
  }, [selectedEventType, selectedWindowId, visibleEvents, windows]);

  const selectedWindow = useMemo(
    () => windows.find((window) => window.id === selectedWindowId) ?? null,
    [windows, selectedWindowId]
  );

  const selectedWindowStartMonth = useMemo(() => {
    if (!selectedWindow) return null;
    const start = toDayStart(toCalendarDate(selectedWindow.start));
    return new Date(start.getFullYear(), start.getMonth(), 1);
  }, [selectedWindow]);

  const selectedWindowEndMonth = useMemo(() => {
    if (!selectedWindow) return null;
    const end = toDayStart(toCalendarDate(selectedWindow.end));
    return new Date(end.getFullYear(), end.getMonth(), 1);
  }, [selectedWindow]);

  const monthGridDays = useMemo(() => buildMonthGrid(currentMonth), [currentMonth]);

  const canGoPrev = useMemo(() => {
    if (!selectedWindowStartMonth) return true;
    return currentMonth.getTime() > selectedWindowStartMonth.getTime();
  }, [currentMonth, selectedWindowStartMonth]);

  const canGoNext = useMemo(() => {
    if (!selectedWindowEndMonth) return true;
    return currentMonth.getTime() < selectedWindowEndMonth.getTime();
  }, [currentMonth, selectedWindowEndMonth]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, EventRow[]>();

    for (const day of monthGridDays) {
      const key = toDateKey(day);
      const dayStart = chapterDayStartMs(day);
      const dayEnd = chapterDayStartMs(addDays(day, 1)) - 1;
      const dayEvents = filteredEvents
        .filter((event) => eventIntersectsRange(event, dayStart, dayEnd))
        .sort((a, b) => compareEventDateTimes(a.start, b.start));
      map.set(key, dayEvents);
    }

    return map;
  }, [filteredEvents, monthGridDays]);

  const selectedDayEvents = selectedDateKey ? eventsByDay.get(selectedDateKey) ?? [] : [];
  const selectedDayDetailsDescription =
    selectedDateKey && selectedDayEvents.length > 0
      ? `${formatDayHeading(selectedDateKey)} - ${selectedDayEvents.length} event${selectedDayEvents.length === 1 ? "" : "s"}`
      : null;

  const upcomingAgendaEvents = useMemo(() => getUpcomingEvents(filteredEvents, agendaNow), [agendaNow, filteredEvents]);
  const agendaGroups = useMemo(() => getAgendaGroups(upcomingAgendaEvents, agendaNow), [agendaNow, upcomingAgendaEvents]);
  const agendaEventCount = upcomingAgendaEvents.length;
  const nextUpEvent = upcomingAgendaEvents[0] ?? null;

  const monthEvents = useMemo(() => {
    const monthStart = chapterDayStartMs(currentMonth);
    const nextMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    return filteredEvents.filter(event => eventIntersectsRange(event, monthStart, chapterDayStartMs(nextMonth) - 1));
  }, [currentMonth, filteredEvents]);
  const exportableEvents = displayMode === "calendar" ? monthEvents : upcomingAgendaEvents;
  const focusedEventId = params.get("event");
  const focusedEvent = visibleEvents.find(event => event.id === focusedEventId) ?? null;
  const phoneAgendaGroups = useMemo(() => {
    const today = toCurrentEventTimestamp(agendaNow).slice(0, 10);
    const groups = new Map<string, EventRow[]>();
    for (const event of upcomingAgendaEvents) {
      const startDay = toEventDateTimeInputValue(event.start).slice(0, 10);
      const day = startDay < today ? today : startDay;
      groups.set(day, [...(groups.get(day) ?? []), event]);
    }
    return [...groups].sort(([left], [right]) => left.localeCompare(right));
  }, [upcomingAgendaEvents, agendaNow]);

  function closePhoneEvent() {
    const next = new URLSearchParams(params);
    next.delete("event");
    setParams(next);
  }

  function exportEvents(rows: EventRow[], filename: string, name?: string) {
    setExportError(null);
    try {
      downloadCalendarExport(rows.map(toCalendarExportEvent), filename, name);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Could not export these events.");
    }
  }

  function exportEvent(event: EventRow) {
    exportEvents([event], `event-${event.id}.ics`);
  }

  function toggleEventExpanded(eventId: string) {
    setExpandedEventIds((current) => {
      const next = new Set(current);
      if (next.has(eventId)) {
        next.delete(eventId);
      } else {
        next.add(eventId);
      }

      return next;
    });
  }

  function focusCalendarWindow(calendarWindow: CalendarWindow) {
    const firstDay = toDayStart(toCalendarDate(calendarWindow.start));
    setSelectedWindowId(calendarWindow.id);
    setCurrentMonth(new Date(firstDay.getFullYear(), firstDay.getMonth(), 1));
    setSelectedDateKey(toDateKey(firstDay));
  }

  function resetWindowDraft() {
    setEditingWindowId(null);
    setWindowDraft(getEmptyCalendarWindowDraft());
  }

  function toggleCalendarWindowsExpanded() {
    if (calendarWindowsExpanded) {
      resetWindowDraft();
      setWindowNotice(null);
      setWindowErrorMessage(null);
    }

    setCalendarWindowsExpanded((current) => !current);
  }

  function beginWindowEdit(calendarWindow: CalendarWindow) {
    setWindowNotice(null);
    setWindowErrorMessage(null);
    setCalendarWindowsExpanded(true);
    setEditingWindowId(calendarWindow.id);
    setWindowDraft({
      name: calendarWindow.label,
      start: calendarWindow.start,
      end: calendarWindow.end,
    });
  }

  async function handleWindowSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canManageCalendarWindows || rolesLoading) {
      setWindowErrorMessage("You do not have permission to manage schedule windows.");
      return;
    }

    const name = windowDraft.name.trim();
    const start = windowDraft.start;
    const end = windowDraft.end;

    if (!name || !start || !end) {
      setWindowErrorMessage("Window name, start, and end are required.");
      return;
    }

    if (end < start) {
      setWindowErrorMessage("Window end date cannot be before the start date.");
      return;
    }

    setSavingWindow(true);
    setWindowNotice(null);
    setWindowErrorMessage(null);

    const isEditingWindow = Boolean(editingWindowId);
    const payload = {
      name,
      start,
      end,
    };

    const query = editingWindowId
      ? supabase
          .from("calendars")
          .update(payload)
          .eq("id", editingWindowId)
          .select(calendarWindowSelectColumns)
          .single()
      : supabase
          .from("calendars")
          .insert(payload)
          .select(calendarWindowSelectColumns)
          .single();

    const { data, error } = await query;

    if (error) {
      setWindowErrorMessage(`Could not ${isEditingWindow ? "update" : "create"} schedule window: ${error.message}`);
      setSavingWindow(false);
      return;
    }

    const savedWindow = normalizeCalendarRow((data ?? {}) as Record<string, unknown>);

    if (!savedWindow) {
      setWindowErrorMessage("Saved schedule window could not be read back from the database.");
      setSavingWindow(false);
      return;
    }

    setWindows((current) =>
      sortCalendarWindows([
        ...current.filter((calendarWindow) => calendarWindow.id !== savedWindow.id),
        savedWindow,
      ])
    );
    focusCalendarWindow(savedWindow);
    resetWindowDraft();
    setWindowNotice(`Schedule window ${isEditingWindow ? "updated" : "created"}.`);
    setSavingWindow(false);
  }

  async function deleteCalendarWindow(calendarWindow: CalendarWindow) {
    if (!canManageCalendarWindows || rolesLoading) {
      setWindowErrorMessage("You do not have permission to manage schedule windows.");
      return;
    }

    if (!window.confirm(`Delete schedule window "${calendarWindow.label}"?`)) {
      return;
    }

    setDeletingWindowId(calendarWindow.id);
    setWindowNotice(null);
    setWindowErrorMessage(null);

    const { error } = await supabase.from("calendars").delete().eq("id", calendarWindow.id);

    if (error) {
      setWindowErrorMessage(`Could not delete schedule window: ${error.message}`);
      setDeletingWindowId(null);
      return;
    }

    setWindows((current) => current.filter((currentWindow) => currentWindow.id !== calendarWindow.id));

    if (selectedWindowId === calendarWindow.id) {
      setSelectedWindowId("all");
    }

    if (editingWindowId === calendarWindow.id) {
      resetWindowDraft();
    }

    setWindowNotice("Schedule window deleted.");
    setDeletingWindowId(null);
  }

  return (
    <Card className={isPhone ? "phone-calendar-page" : undefined}>
      <PageHeader
        title={isPhone ? "Calendar" : "Scheduling"}
        subtitle={isPhone ? "Chapter time · America/New_York" : "Official chapter schedule with school schedule windows. All event times are shown in America/New_York."}
        bordered
        actions={
          !isPhone && !rolesLoading && canManageEvents ? (
            <Button to="/app/events/manage">Manage Events</Button>
          ) : undefined
        }
      />

      {isPhone && <div className="phone-page-actions">
        <Button variant="outline-secondary" size="sm" aria-expanded={filtersExpanded} aria-controls="calendar-filters"
          onClick={() => setFiltersExpanded(expanded => !expanded)}>Filters</Button>
        {(selectedEventType !== "all" || selectedWindowId !== "all") && <span className="text-body-secondary">Filtered events</span>}
      </div>}
      <div className={isPhone ? "phone-calendar-options" : "schedule-control-bar"}>
        {(!isPhone || filtersExpanded) && <div id="calendar-filters" className="schedule-filter-row">
          <Select
            id="windowFilter"
            className="schedule-filter-field"
            label="Schedule"
            value={selectedWindowId}
            onChange={(event) => {
              const nextId = event.target.value;
              setSelectedWindowId(nextId);

              if (nextId === "all") {
                return;
              }

              const nextWindow = windows.find((window) => window.id === nextId);
              if (!nextWindow) {
                return;
              }

              const firstDay = toDayStart(toCalendarDate(nextWindow.start));
              setCurrentMonth(new Date(firstDay.getFullYear(), firstDay.getMonth(), 1));
              setSelectedDateKey(toDateKey(firstDay));
            }}
          >
            <option value="all">All windows and off-schedule events</option>
            {windows.map((window) => (
              <option key={window.id} value={window.id}>
                {window.label} ({window.start} to {window.end})
              </option>
            ))}
          </Select>

          <Select
            id="eventTypeFilter"
            className="schedule-filter-field"
            label="Event type"
            value={selectedEventType}
            onChange={(event) => setSelectedEventType(event.target.value as EventTypeFilter)}
          >
            <option value="all">All event types</option>
            {eventTypeOptions.map((eventType) => (
              <option key={eventType.slug} value={eventType.slug}>
                {eventType.label}
              </option>
            ))}
          </Select>
          {isPhone && <div className="phone-page-actions">
            <Button variant="outline-secondary" size="sm" disabled={loading || rolesLoading || !!errorMessage || upcomingAgendaEvents.length === 0}
              onClick={() => exportEvents(upcomingAgendaEvents, "made-portal-upcoming.ics", "Made Portal — Upcoming events")}>
              Export upcoming events (.ics)
            </Button>
            {!rolesLoading && canManageEvents && <Button to="/app/events/manage" variant="outline-secondary" size="sm">Manage events</Button>}
          </div>}
        </div>}

        {!isPhone && <div className="schedule-view-actions">
          <Button variant="outline-secondary" disabled={loading || rolesLoading || !!errorMessage || exportableEvents.length === 0}
            onClick={() => exportEvents(exportableEvents,
              displayMode === "calendar" ? `made-portal-${toDateKey(currentMonth).slice(0, 7)}.ics` : "made-portal-upcoming.ics",
              displayMode === "calendar" ? `Made Portal — ${formatMonthHeading(currentMonth)}` : "Made Portal — Upcoming events")}>
            {displayMode === "calendar" ? "Export this month (.ics)" : "Export upcoming events (.ics)"}
          </Button>
          {displayMode === "agenda" ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="schedule-view-toggle"
              onClick={() => setDisplayMode("calendar")}
            >
              Month View
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="schedule-view-toggle"
              onClick={() => setDisplayMode("agenda")}
            >
              Agenda
            </Button>
          )}
        </div>}
      </div>

      {(!isPhone || filtersExpanded) && !rolesLoading && canManageCalendarWindows && (
        <section className="calendar-window-management">
          <SectionHeader
            className="mt-0"
            size="sm"
            title="Schedule windows"
            description="Date windows used by the schedule filter."
            actions={
              <div className="calendar-window-header-actions">
                {calendarWindowsExpanded && editingWindowId && (
                  <Button type="button" variant="outline-secondary" size="sm" onClick={resetWindowDraft}>
                    Cancel edit
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline-secondary"
                  size="sm"
                  aria-expanded={calendarWindowsExpanded}
                  aria-controls="calendar-window-management-panel"
                  onClick={toggleCalendarWindowsExpanded}
                >
                  {calendarWindowsExpanded ? "Hide" : "Manage"}
                </Button>
              </div>
            }
          />

          {calendarWindowsExpanded && (
            <div id="calendar-window-management-panel" className="calendar-window-panel">
              <form className="calendar-window-form" onSubmit={handleWindowSubmit}>
                <div className="budget-form-grid">
                  <Input
                    className="budget-form-full"
                    label="Window name"
                    placeholder="Fall semester"
                    value={windowDraft.name}
                    onChange={(event) => setWindowDraft((current) => ({ ...current, name: event.target.value }))}
                  />
                  <Input
                    label="Start"
                    type="date"
                    value={windowDraft.start}
                    onChange={(event) => setWindowDraft((current) => ({ ...current, start: event.target.value }))}
                  />
                  <Input
                    label="End"
                    type="date"
                    value={windowDraft.end}
                    onChange={(event) => setWindowDraft((current) => ({ ...current, end: event.target.value }))}
                  />
                </div>

                <div className="d-flex gap-2 flex-wrap">
                  <Button type="submit" loading={savingWindow} disabled={savingWindow}>
                    {editingWindowId ? "Save window" : "Create window"}
                  </Button>
                  {editingWindowId && (
                    <Button type="button" variant="outline-secondary" onClick={resetWindowDraft}>
                      Cancel
                    </Button>
                  )}
                </div>
              </form>

              {windowNotice && <p className="calendar-window-notice">{windowNotice}</p>}
              {windowErrorMessage && <p className="calendar-window-error">{windowErrorMessage}</p>}

              {windows.length === 0 ? (
                <EmptyState
                  compact
                  title="No schedule windows"
                  description="Create one to make it available in the schedule filter."
                />
              ) : (
                <div className="calendar-window-list">
                  {windows.map((calendarWindow) => (
                    <article key={calendarWindow.id} className="calendar-window-row">
                      <div>
                        <h3>{calendarWindow.label}</h3>
                        <p>{calendarWindow.start} to {calendarWindow.end}</p>
                      </div>
                      <div className="calendar-window-actions">
                        <Button type="button" variant="outline-secondary" size="sm" onClick={() => focusCalendarWindow(calendarWindow)}>
                          View
                        </Button>
                        <Button type="button" variant="outline-secondary" size="sm" onClick={() => beginWindowEdit(calendarWindow)}>
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          loading={deletingWindowId === calendarWindow.id}
                          disabled={deletingWindowId === calendarWindow.id}
                          onClick={() => deleteCalendarWindow(calendarWindow)}
                        >
                          Delete
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {!isPhone && <div className="mt-4 d-flex flex-wrap gap-2 align-items-end justify-content-between">
        <SectionHeader
          className="mt-0"
          title={displayMode === "agenda" ? "Agenda" : "Month View"}
          description={
            displayMode === "agenda"
              ? `Showing ${agendaEventCount} upcoming event${agendaEventCount === 1 ? "" : "s"} in these filters.`
              : `Showing ${monthEvents.length} event${monthEvents.length === 1 ? "" : "s"} this month in these filters.`
          }
        />
        <div className="d-flex gap-2 flex-wrap">
          {displayMode === "calendar" ? (
            <>
              <Button
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!canGoPrev}
                onClick={() => setCurrentMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}
              >
                Previous
              </Button>
              {!selectedWindow && (
                <Button
                  type="button"
                  variant="outline-secondary"
                  size="sm"
                  onClick={() => {
                    const today = chapterToday();
                    setCurrentMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                    setSelectedDateKey(toDateKey(today));
                  }}
                >
                  Today
                </Button>
              )}
              <Button
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!canGoNext}
                onClick={() => setCurrentMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}
              >
                Next
              </Button>
            </>
          ) : null}
        </div>
      </div>}

      {loading && <p className="announcements-state">Loading calendar...</p>}
      {errorMessage && <p className="mt-4 text-danger">{errorMessage}</p>}
      {exportError && <p className="mt-4 text-danger" role="alert">{exportError}</p>}

      {isPhone && !loading && !rolesLoading && (focusedEventId ? <section aria-label="Event details">
        <Button variant="ghost" size="sm" onClick={closePhoneEvent}>← Back to agenda</Button>
        {focusedEvent ? <AgendaEventCard event={focusedEvent} windows={windows} isExpanded onToggle={closePhoneEvent}
          detailIdPrefix="phone-focused-event" onExport={exportEvent} />
          : <p role="status">This event is unavailable or is not visible to your account.</p>}
      </section> : <div className="phone-calendar-agenda">
        {phoneAgendaGroups.length === 0 ? <EmptyState compact title="No upcoming events" description="Try changing your filters." />
          : phoneAgendaGroups.map(([day, dayEvents]) => <section key={day} className="phone-agenda-day" aria-label={formatDayHeading(day)}>
            <h2 className="phone-day-heading">{formatDayHeading(day)}</h2>
            <div className="phone-list">{dayEvents.map(event => <AgendaEventCard key={event.id} event={event} windows={windows}
              isExpanded={expandedEventIds.has(event.id)} onToggle={toggleEventExpanded} detailIdPrefix="phone-agenda-event" onExport={exportEvent} />)}</div>
          </section>)}
      </div>)}

      {!loading && displayMode === "calendar" && filteredEvents.length === 0 && (
        <EmptyState
          title="No events in this view"
          description="No events match your current visibility and schedule filter."
        />
      )}

      {!isPhone && !loading && displayMode === "agenda" && (
        <>
          <section className="next-up-section" aria-label="Next Up">
            <SectionHeader
              className="mt-0"
              size="sm"
              title="Next Up"
              description="The next event visible under the current filters."
            />
            {nextUpEvent ? (
              <AgendaEventCard
                event={nextUpEvent}
                windows={windows}
                isExpanded={expandedEventIds.has(nextUpEvent.id)}
                onToggle={toggleEventExpanded}
                detailIdPrefix="next-up-event-details"
                onExport={exportEvent}
                variant="next-up"
              />
            ) : (
              <EmptyState
                compact
                title="No upcoming events match these filters."
                description="Try another schedule window or event type."
              />
            )}
          </section>

          {agendaEventCount > 0 && (
            <div className="agenda-group-list">
              {agendaGroups.map((group) => {
                const groupHeadingId = `agenda-heading-${group.key}`;

                return (
                  <section key={group.key} className="agenda-group" aria-labelledby={groupHeadingId}>
                    <div className="agenda-group-header">
                      <h3 id={groupHeadingId}>{group.title}</h3>
                      <span>
                        {group.events.length} event{group.events.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    {group.events.length === 0 ? (
                      <p className="agenda-group-empty">{group.emptyMessage}</p>
                    ) : (
                      <div className="agenda-card-list">
                        {group.events.map((event) => (
                          <AgendaEventCard
                            key={`${group.key}-${event.id}`}
                            event={event}
                            windows={windows}
                            isExpanded={expandedEventIds.has(event.id)}
                            onToggle={toggleEventExpanded}
                            detailIdPrefix={`agenda-${group.key}-event-details`}
                            onExport={exportEvent}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {!loading && displayMode === "calendar" && filteredEvents.length > 0 && (
        <>
          {selectedDayDetailsDescription && (
            <section className="month-event-details-section" aria-label="Selected day details">
              <SectionHeader
                className="mt-0"
                size="sm"
                title="Selected day details"
                description={selectedDayDetailsDescription}
              />
              <div className="agenda-card-list">
                {selectedDayEvents.map((event) => (
                  <AgendaEventCard
                    key={event.id}
                    event={event}
                    windows={windows}
                    isExpanded={expandedEventIds.has(event.id)}
                    onToggle={toggleEventExpanded}
                    detailIdPrefix="month-event-details"
                    onExport={exportEvent}
                  />
                ))}
              </div>
            </section>
          )}

          <div className="month-calendar-section">
            <h3 className="h4 mb-3">
              {selectedWindow
                ? `${selectedWindow.label} (${selectedWindow.start} to ${selectedWindow.end})`
                : formatMonthHeading(currentMonth)}
            </h3>
            <div className="calendar-grid-labels">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => (
                <div key={label} className="calendar-grid-label">
                  {label}
                </div>
              ))}
            </div>
            <div className="calendar-grid">
              {monthGridDays.map((day) => {
                const key = toDateKey(day);
                const dayEvents = eventsByDay.get(key) ?? [];
                const inMonth = day.getMonth() === currentMonth.getMonth();
                const inWindowRange = selectedWindow ? isDayWithinWindow(day, selectedWindow) : true;
                const isSelected = key === selectedDateKey;

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!inWindowRange}
                    className={`calendar-day ${inMonth && inWindowRange ? "" : "is-muted"} ${isSelected ? "is-selected" : ""}`}
                    onClick={() => {
                      if (!inWindowRange) return;
                      setSelectedDateKey(key);
                    }}
                  >
                    <span className="calendar-day-number">{day.getDate()}</span>
                    <div className="calendar-day-events">
                      {dayEvents.slice(0, 2).map((event) => (
                        <div
                          key={`${key}-${event.id}`}
                          className={`calendar-event-chip ${getEventTypeClassName(event.event_type)}`}
                          title={`${event.is_mandatory ? "Mandatory · " : ""}${getEventTagsLabel(event.event_tags, event.event_type)}: ${event.title}`}
                        >
                          <strong>{formatEventTime(event, day)}</strong> {event.is_mandatory && <span>Mandatory · </span>}{event.title}
                        </div>
                      ))}
                      {dayEvents.length > 2 && <div className="calendar-event-more">+{dayEvents.length - 2} more</div>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
