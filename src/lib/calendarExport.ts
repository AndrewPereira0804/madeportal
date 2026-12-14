import { eventDateTimeToInstant } from "./eventDateTime.ts";

export type CalendarExportEvent = {
  id: string;
  title: string;
  description?: string | null;
  start: string;
  end: string;
  is_mandatory?: boolean;
  location?: string | null;
};

function escapeCalendarText(value: string) {
  return Array.from(value)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127 || character === "\t" || character === "\r" || character === "\n";
    }).join("")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

// RFC 5545 section 3.1: fold at 75 UTF-8 octets, including continuation spaces.
function foldCalendarLine(line: string) {
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let segment = "";
  let size = 0;
  for (const character of line) {
    const characterSize = encoder.encode(character).length;
    if (size + characterSize > 75) {
      lines.push(segment);
      segment = " ";
      size = 1;
    }
    segment += character;
    size += characterSize;
  }
  lines.push(segment);
  return lines.join("\r\n");
}

function calendarTimestamp(date: Date) {
  if (!Number.isFinite(date.getTime())) throw new Error("The calendar export date is invalid.");
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function createCalendarExport(
  events: CalendarExportEvent[],
  { name = "Made Portal", now = new Date() }: { name?: string; now?: Date } = {},
) {
  if (events.length === 0) throw new Error("There are no events to export.");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Made Portal//Chapter Calendar//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeCalendarText(name)}`,
  ];
  const stamp = calendarTimestamp(now);
  const seen = new Set<string>();
  for (const event of events) {
    if (!event.id.trim()) throw new Error("An event is missing its calendar identifier.");
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const start = eventDateTimeToInstant(event.start);
    const end = eventDateTimeToInstant(event.end);
    if (!start || !end || end <= start) {
      throw new Error(`The dates for "${event.title}" cannot be exported. Please ask an event manager to correct them.`);
    }
    const description = [event.description?.trim(), event.is_mandatory ? "Attendance: Mandatory." : null]
      .filter(Boolean).join("\n\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${encodeURIComponent(event.id)}@made-portal`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${calendarTimestamp(start)}`,
      `DTEND:${calendarTimestamp(end)}`,
      `SUMMARY:${escapeCalendarText(event.title)}`,
    );
    if (description) lines.push(`DESCRIPTION:${escapeCalendarText(description)}`);
    if (event.location?.trim()) lines.push(`LOCATION:${escapeCalendarText(event.location.trim())}`);
    lines.push(`X-MADE-MANDATORY:${event.is_mandatory ? "TRUE" : "FALSE"}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldCalendarLine).join("\r\n")}\r\n`;
}

export function downloadCalendarExport(events: CalendarExportEvent[], filename: string, name?: string) {
  const content = createCalendarExport(events, { name });
  const url = URL.createObjectURL(new Blob([content], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[^a-zA-Z0-9._-]/g, "-");
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Keep the object URL alive until the browser has started its download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
