/** Calendar rules shared by the server, the feed and the web app. Dates are YYYY-MM-DD; times are YYYY-MM-DDTHH:MM in the event's own time zone. */
export type Rule = { every: number; unit: "day" | "weekday" | "week" | "month" | "year"; until?: string };
export type Span = { start: string; end: string };
const DAY = 86_400_000;
const parse = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => format(parse(day) + n * DAY);
export const daysBetween = (from: string, to: string) => Math.round((parse(to) - parse(from)) / DAY);
/** Moves a date or local time by whole days, keeping the time. */
export const moveDays = (value: string, n: number) => addDays(value, n) + value.slice(10);

function nth(start: string, rule: Rule, n: number) {
  if (rule.unit === "month" || rule.unit === "year") {
    const first = new Date(parse(start)), day = first.getUTCDate();
    first.setUTCDate(1);
    first.setUTCMonth(first.getUTCMonth() + n * rule.every * (rule.unit === "year" ? 12 : 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    first.setUTCDate(Math.min(day, last));
    return format(first.getTime());
  }
  return addDays(start, n * rule.every * (rule.unit === "week" ? 7 : 1));
}

/** Every occurrence that overlaps the days from..to, inclusive. */
export function occurrences(event: Span & { recurrence?: Rule | null }, from: string, to: string): Span[] {
  const length = daysBetween(event.start, event.end), rule = event.recurrence;
  if (!rule) return event.start.slice(0, 10) <= to && event.end.slice(0, 10) >= from ? [{ start: event.start, end: event.end }] : [];
  const step = rule.unit === "year" ? 366 * rule.every : rule.unit === "month" ? 31 * rule.every : rule.unit === "week" ? 7 * rule.every : rule.unit === "weekday" ? 1 : rule.every;
  const found: Span[] = [];
  // Start near the window, so a daily event from years ago costs no more than a new one.
  for (let n = Math.max(0, Math.floor((daysBetween(event.start, from) - length) / step) - 1); ; n++) {
    const day = nth(event.start, rule, n);
    if (day > to || (rule.until && day > rule.until)) return found;
    if (rule.unit === "weekday" && n > 0 && [0, 6].includes(new Date(parse(day)).getUTCDay())) continue;
    const end = addDays(day, length);
    if (end >= from) found.push({ start: day + event.start.slice(10), end: end + event.end.slice(10) });
  }
}

/** The instant a wall clock in timeZone shows this local time. A time skipped by a clock change moves forward by the gap. */
export function toInstant(local: string, timeZone: string) {
  const wanted = Date.parse(`${local}:00Z`);
  const shown = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  const before = shown(wanted - DAY) - (wanted - DAY), after = shown(wanted + DAY) - (wanted + DAY);
  for (const offset of [before, after]) if (shown(wanted - offset) === wanted) return new Date(wanted - offset);
  return new Date(wanted - before);
}

export type FeedEvent = Span & { id: string; title: string; description: string; location: string; allDay: boolean; timeZone: string; recurrence?: Rule | null; updatedAt: number };
export type FeedTask = { id: string; title: string; description: string; dueDate: string; updatedAt: number };

const utc = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const escape = (text: string) => text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/** Lines may be at most 75 bytes, and must not be cut inside a character. */
function fold(line: string) {
  const out: string[] = [];
  let part = "", size = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 74) { out.push(part); part = ""; size = 0; }
    part += char; size += bytes;
  }
  return [...out, part].join("\r\n ");
}

/** An iCalendar file. Repeats are written out one by one in UTC, so no app has to interpret our repeat rules or time zones. */
export function toICS(name: string, events: FeedEvent[], tasks: FeedTask[], from: string, to: string) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Luma//Calendar feed//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escape(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  const day = (value: string) => value.slice(0, 10).replace(/-/g, "");
  const add = (uid: string, updatedAt: number, fields: string[]) => lines.push("BEGIN:VEVENT", `UID:${uid}@luma`, `DTSTAMP:${utc(new Date(updatedAt))}`, `LAST-MODIFIED:${utc(new Date(updatedAt))}`, ...fields, "END:VEVENT");
  for (const e of events) for (const o of occurrences(e, from, to)) {
    add(e.recurrence ? `${e.id}-${day(o.start)}` : e.id, e.updatedAt, [
      ...(e.allDay ? [`DTSTART;VALUE=DATE:${day(o.start)}`, `DTEND;VALUE=DATE:${day(addDays(o.end, 1))}`] : [`DTSTART:${utc(toInstant(o.start, e.timeZone))}`, `DTEND:${utc(toInstant(o.end, e.timeZone))}`]),
      `SUMMARY:${escape(e.title)}`, ...(e.location ? [`LOCATION:${escape(e.location)}`] : []), ...(e.description ? [`DESCRIPTION:${escape(e.description)}`] : []),
    ]);
  }
  for (const t of tasks) if (t.dueDate >= from && t.dueDate <= to) {
    add(`task-${t.id}`, t.updatedAt, [`DTSTART;VALUE=DATE:${day(t.dueDate)}`, `DTEND;VALUE=DATE:${day(addDays(t.dueDate, 1))}`, `SUMMARY:${escape(`☐ ${t.title}`)}`, ...(t.description ? [`DESCRIPTION:${escape(t.description)}`] : []), "TRANSP:TRANSPARENT"]);
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
