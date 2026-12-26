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

const clocks = new Map<string, Intl.DateTimeFormat>(); // costly to make, and a feed needs thousands of lookups
/** How far a time zone's clocks are ahead of UTC at an instant. */
function offsetAt(at: number, timeZone: string) {
  let clock = clocks.get(timeZone);
  if (!clock) clocks.set(timeZone, (clock = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })));
  const p = Object.fromEntries(clock.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - Math.floor(at / 60_000) * 60_000;
}
/** The instant a wall clock in timeZone shows this local time. A time skipped by a clock change moves forward by the gap. */
export function toInstant(local: string, timeZone: string) {
  const wanted = Date.parse(`${local}:00Z`), before = offsetAt(wanted - DAY, timeZone), after = offsetAt(wanted + DAY, timeZone);
  for (const offset of [before, after]) if (offsetAt(wanted - offset, timeZone) === offset) return new Date(wanted - offset);
  return new Date(wanted - before);
}
/** An event's real start and end. If a clock change swallows its length, it keeps the length it was given. */
export function instants(span: Span, timeZone: string) {
  const start = toInstant(span.start, timeZone), end = toInstant(span.end, timeZone);
  return { start, end: end > start ? end : new Date(start.getTime() + Date.parse(`${span.end}:00Z`) - Date.parse(`${span.start}:00Z`)) };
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

const two = (n: number) => String(n).padStart(2, "0");
const compact = (value: string) => value.replace(/[-:]/g, "") + (value.includes("T") ? "00" : "");
/** Our repeats fall back to a month's last day when it has no such day. Calendar programs disagree on how to say that in a rule. */
const needsCopies = (start: string, rule: Rule) => Number(start.slice(8, 10)) > 28 && (rule.unit === "month" || (rule.unit === "year" && start.slice(5, 10) === "02-29"));
/** Our other repeat rules in iCalendar's terms. */
function rrule(rule: Rule, timeZone: string | null) {
  const parts = {
    day: ["FREQ=DAILY"], week: ["FREQ=WEEKLY"], weekday: ["FREQ=WEEKLY", "BYDAY=MO,TU,WE,TH,FR"],
    month: ["FREQ=MONTHLY"], year: ["FREQ=YEARLY"],
  }[rule.unit];
  if (rule.every > 1) parts.push(`INTERVAL=${rule.every}`);
  if (rule.until) parts.push(`UNTIL=${timeZone ? utc(toInstant(`${rule.until}T23:59`, timeZone)) : compact(rule.until)}`);
  return `RRULE:${parts.join(";")}`;
}
/** A time zone written out change by change, as the format requires for repeating times. */
function zoneLines(timeZone: string, from: string, to: string) {
  const lines = ["BEGIN:VTIMEZONE", `TZID:${timeZone}`], end = parse(to);
  const signed = (ms: number) => { const m = Math.round(Math.abs(ms) / 60_000); return `${ms < 0 ? "-" : "+"}${two(Math.floor(m / 60))}${two(m % 60)}`; };
  const add = (kind: string, at: number, before: number, after: number) => lines.push(`BEGIN:${kind}`, `DTSTART:${utc(new Date(at + before)).replace("Z", "")}`, `TZOFFSETFROM:${signed(before)}`, `TZOFFSETTO:${signed(after)}`, `END:${kind}`);
  let at = Math.max(parse(from), 0), offset = offsetAt(at, timeZone);
  add("STANDARD", at, offset, offset);
  for (; at < end; at += 7 * DAY) {
    const next = offsetAt(at + 7 * DAY, timeZone);
    if (next === offset) continue;
    let low = at, high = at + 7 * DAY;
    while (high - low > 60_000) { const middle = Math.floor((low + high) / 120_000) * 60_000; if (offsetAt(middle, timeZone) === offset) low = middle; else high = middle; }
    add(next > offset ? "DAYLIGHT" : "STANDARD", high, offset, next);
    offset = next;
  }
  return [...lines, "END:VTIMEZONE"];
}

/** An iCalendar file. Repeating events are rules, not copies, so its size does not depend on how long they go on. */
export function toICS(name: string, events: FeedEvent[], tasks: FeedTask[], from: string, to: string) {
  const head = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Luma//Calendar feed//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escape(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  const lines: string[] = [], zones = new Map<string, string>();
  const add = (uid: string, updatedAt: number, fields: string[]) => lines.push("BEGIN:VEVENT", `UID:${uid}@luma`, `DTSTAMP:${utc(new Date(updatedAt))}`, `LAST-MODIFIED:${utc(new Date(updatedAt))}`, ...fields, "END:VEVENT");
  const once = (e: FeedEvent, o: Span) => {
    if (e.allDay) return [`DTSTART;VALUE=DATE:${compact(o.start)}`, `DTEND;VALUE=DATE:${compact(addDays(o.end, 1))}`];
    const real = instants(o, e.timeZone);
    return [`DTSTART:${utc(real.start)}`, `DTEND:${utc(real.end)}`];
  };
  for (const e of events) {
    const text = [`SUMMARY:${escape(e.title)}`, ...(e.location ? [`LOCATION:${escape(e.location)}`] : []), ...(e.description ? [`DESCRIPTION:${escape(e.description)}`] : [])];
    const rule = e.recurrence;
    if (!rule) { if (occurrences(e, from, to).length) add(e.id, e.updatedAt, [...once(e, e), ...text]); continue; }
    if (rule.until && rule.until < addDays(from, -366)) continue;
    if (needsCopies(e.start, rule)) { for (const o of occurrences(e, from, to)) add(`${e.id}-${compact(o.start.slice(0, 10))}`, e.updatedAt, [...once(e, o), ...text]); continue; }
    let first: Span = e;
    if (rule.unit === "weekday" && [0, 6].includes(new Date(parse(e.start)).getUTCDay())) {
      // It starts on a weekend, which its own rule would not include.
      add(`${e.id}-first`, e.updatedAt, [...once(e, e), ...text]);
      const second = occurrences(e, addDays(e.start, 1), addDays(e.start, 4)).find((o) => o.start > e.start);
      if (!second) continue;
      first = second;
    }
    if (e.allDay) { add(e.id, e.updatedAt, [...once(e, first), rrule(rule, null), ...text]); continue; }
    // A length, not an end: programs repeat the first occurrence's exact length, which a clock change that night would make an hour off for good.
    const known = zones.get(e.timeZone);
    if (!known || first.start < known) zones.set(e.timeZone, first.start);
    add(e.id, e.updatedAt, [`DTSTART;TZID=${e.timeZone}:${compact(first.start)}`, `DURATION:PT${Math.round((Date.parse(`${first.end}:00Z`) - Date.parse(`${first.start}:00Z`)) / 60_000)}M`, rrule(rule, e.timeZone), ...text]);
  }
  for (const t of tasks) if (t.dueDate >= from && t.dueDate <= to) {
    add(`task-${t.id}`, t.updatedAt, [`DTSTART;VALUE=DATE:${compact(t.dueDate)}`, `DTEND;VALUE=DATE:${compact(addDays(t.dueDate, 1))}`, `SUMMARY:${escape(`☐ ${t.title}`)}`, ...(t.description ? [`DESCRIPTION:${escape(t.description)}`] : []), "TRANSP:TRANSPARENT"]);
  }
  const zoneText = [...zones].flatMap(([zone, start]) => zoneLines(zone, addDays(start, -14), addDays(to, 1500)));
  return [...head, ...zoneText, ...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
