const chapterDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

export function getChapterDate(date = new Date()) {
  const parts = Object.fromEntries(chapterDateFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Expected a calendar date.");
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("Invalid calendar date.");
  return date;
}

export function shiftCalendarDate(value: string, offset: number) {
  const date = calendarDate(value);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function getChapterWeekStart(date = new Date()) {
  const today = getChapterDate(date);
  return shiftCalendarDate(today, -calendarDate(today).getUTCDay());
}

export function formatCalendarDate(value: string, options: Intl.DateTimeFormatOptions) {
  return calendarDate(value).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
}

// Database timestamps are New York wall times. Half-open ranges keep an event
// ending at midnight off the following day, and retain events spanning days.
export function eventOverlapsCalendarDay(event: { start: string; end: string }, day: string) {
  const start = event.start.replace(" ", "T");
  const end = event.end.replace(" ", "T");
  return start < `${shiftCalendarDate(day, 1)}T00:00:00` && end > `${day}T00:00:00`;
}
