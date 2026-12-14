const eventDateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/;

export const eventTimeZone = "America/New_York";

type EventDateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

const defaultDateTimeOptions: Intl.DateTimeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
};

const timeZoneFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: eventTimeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function parseFloatingEventDateTime(value: string): EventDateTimeParts | null {
  const match = value.trim().match(eventDateTimePattern);
  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, second = "00", fraction = "0"] = match;
  const millisecond = Number(fraction.slice(0, 3).padEnd(3, "0"));

  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    millisecond,
  };
  const date = toUtcDate(parts);
  if (parts.year < 1 || parts.month < 1 || parts.month > 12 || parts.day < 1 ||
      parts.hour > 23 || parts.minute > 59 || parts.second > 59 ||
      date.getUTCFullYear() !== parts.year || date.getUTCMonth() !== parts.month - 1 ||
      date.getUTCDate() !== parts.day) return null;
  return parts;
}

function toUtcDate(parts: EventDateTimeParts) {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, parts.millisecond);
  return date;
}

function toDate(parts: EventDateTimeParts) {
  return new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond,
  );
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function formatPartsForTimestamp(parts: EventDateTimeParts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(
    parts.second,
  )}`;
}

function getTimeZonePartMap(date: Date) {
  return Object.fromEntries(timeZoneFormatter.formatToParts(date).map((part) => [part.type, part.value]));
}

function toEventTimeZoneTimestamp(date: Date) {
  const parts = getTimeZonePartMap(date);

  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Resolve New York wall time; repeated fall-back times use the first occurrence. */
export function eventDateTimeToInstant(value: string | null | undefined): Date | null {
  if (!value) return null;
  const cleaned = value.trim();
  const parts = parseFloatingEventDateTime(cleaned);
  if (!parts) {
    // Explicitly zoned timestamps are already instants. Never interpret an
    // invalid wall time or date-only string in the browser's local timezone.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(cleaned)) return null;
    const localPart = cleaned.replace(/(?:Z|[+-]\d{2}:?\d{2})$/i, "");
    if (!parseFloatingEventDateTime(localPart)) return null;
    const date = new Date(cleaned);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const wallTimeMs = toUtcDate(parts).getTime();
  const candidates: number[] = [];
  // Both sides of the transition supply the two possible fall-back offsets.
  for (const delta of [-86_400_000, 0, 86_400_000]) {
    const sample = new Date(wallTimeMs + delta);
    const mapped = getTimeZonePartMap(sample);
    const mappedUtc = toUtcDate({
      year: Number(mapped.year), month: Number(mapped.month), day: Number(mapped.day),
      hour: Number(mapped.hour), minute: Number(mapped.minute), second: Number(mapped.second), millisecond: 0,
    }).getTime();
    const offset = mappedUtc - (sample.getTime() - parts.millisecond);
    const candidate = new Date(wallTimeMs - offset);
    if (toEventTimeZoneTimestamp(candidate) === formatPartsForTimestamp(parts)) candidates.push(candidate.getTime());
  }
  return candidates.length ? new Date(Math.min(...candidates)) : null;
}

export function toEventTimestamp(localDateTimeValue: string) {
  const parsed = parseFloatingEventDateTime(localDateTimeValue);
  if (!parsed) {
    return localDateTimeValue.trim();
  }

  return formatPartsForTimestamp(parsed);
}

export function toEventDateTimeInputValue(value: string | null | undefined) {
  if (!value) {
    return "";
  }

  const parsed = parseFloatingEventDateTime(value);
  if (parsed) {
    return `${parsed.year}-${pad(parsed.month)}-${pad(parsed.day)}T${pad(parsed.hour)}:${pad(parsed.minute)}`;
  }

  const date = eventDateTimeToInstant(value);
  if (!date) {
    return "";
  }

  return toEventTimeZoneTimestamp(date).slice(0, 16);
}

/** Calendar-grid coordinate in the viewer's timezone, not an absolute instant. */
export function parseEventDateTime(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const parsed = parseFloatingEventDateTime(value);
  if (parsed) {
    return toDate(parsed);
  }

  const date = eventDateTimeToInstant(value);
  const chapterParts = date ? parseFloatingEventDateTime(toEventTimeZoneTimestamp(date)) : null;
  return chapterParts ? toDate(chapterParts) : null;
}

export function getEventDateTimeMs(value: string | null | undefined) {
  return parseEventDateTime(value)?.getTime() ?? 0;
}

export function compareEventDateTimes(left: string | null | undefined, right: string | null | undefined) {
  return getEventDateTimeMs(left) - getEventDateTimeMs(right);
}

export function getEventDateTimeRangeError(start: string, end: string) {
  const first = eventDateTimeToInstant(start);
  const last = eventDateTimeToInstant(end);
  if (!first || !last) return "Enter valid start and end times in America/New_York. Times skipped by daylight saving time are not available.";
  return last.getTime() > first.getTime() ? null : "End date/time must be after start date/time.";
}

export function isEventEndAfterStart(start: string, end: string) {
  return getEventDateTimeRangeError(start, end) === null;
}

export function formatEventDateTime(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = defaultDateTimeOptions,
) {
  const date = eventDateTimeToInstant(value);
  return date ? date.toLocaleString("en-US", { ...options, timeZone: eventTimeZone }) : "Time not set";
}

export function toCurrentEventTimestamp(date = new Date()) {
  return toEventTimeZoneTimestamp(date);
}
