import { addDays } from "./calendar";

export type Quick = { title: string; dueDate?: string; remindAt?: string; priority?: number; project?: string; recurrence?: { every: number; unit: "day" | "weekday" | "week" | "month" } };
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
/** What may follow a date or time that is not introduced by "on", "by" or "at": nothing, or another date or time. */
const ENDS = /^\s*(?:$|at\s|noon\s|every\s|\d{1,2}(?::\d\d)?\s?[ap]m\s|\d{1,2}:\d\d\s)/i;
const PRIORITIES: Record<string, number> = { urgent: 1, high: 2, medium: 3 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const next = (today: string, target: number) => addDays(today, (target - weekday(today) + 7) % 7 || 7);

/** Reads "Pay rent friday 9am every month #Home !1". Only clear matches are taken out of the title; the form shows what was understood. */
export function parseQuickAdd(input: string, today: string, now = "00:00"): Quick {
  const out: Quick = { title: "" };
  let text = ` ${input} `, repeatsFrom: string | undefined;
  const take = (pattern: RegExp, accept: (m: RegExpExecArray) => boolean | void) => {
    const m = pattern.exec(text);
    if (m && accept(m) !== false) text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  };
  take(/\s#(?:"([^"]+)"|([\p{L}_][\p{L}\p{N}_&-]*))(?=\s)/u, (m) => { out.project = m[1] ?? m[2].replace(/_/g, " "); });
  take(/\s!([1-3]|urgent|high|medium)(?=\s)/i, (m) => { out.priority = PRIORITIES[m[1].toLowerCase()] ?? Number(m[1]); });
  take(/\severy\s+(?:(\d{1,3})\s+)?(day|weekday|week|month)s?(?=\s)/i, (m) => {
    const every = Number(m[1] ?? 1), unit = m[2].toLowerCase() as "day";
    if (every < 1 || every > 365 || (m[2].toLowerCase() === "weekday" && every !== 1)) return false;
    out.recurrence = { every, unit };
  });
  take(new RegExp(`\\severy\\s+(${DAYS.join("|")})(?=\\s)`, "i"), (m) => {
    if (out.recurrence) return false;
    const day = DAYS.indexOf(m[1].toLowerCase());
    out.recurrence = { every: 1, unit: "week" };
    out.dueDate = repeatsFrom = weekday(today) === day ? today : next(today, day);
  });
  const due = (day: string) => { if (out.dueDate) return false; out.dueDate = day; };
  take(/\s(?:on\s+|by\s+|due\s+)?(today|tonight|tomorrow|tmr)(?=\s)/i, (m) => due(/^to(day|night)$/i.test(m[1]) ? today : addDays(today, 1)));
  take(/\sin\s+(\d{1,3})\s+(day|week)s?(?=\s)/i, (m) => due(addDays(today, Number(m[1]) * (m[2].toLowerCase() === "week" ? 7 : 1))));
  take(/\s(?:on\s+|by\s+|due\s+)?(\d{4}-\d{2}-\d{2})(?=\s)/, (m) => (Number.isFinite(Date.parse(m[1])) && new Date(m[1]).toISOString().slice(0, 10) === m[1] ? due(m[1]) : false));
  take(new RegExp(`\\s(?:on\\s+|by\\s+|due\\s+)?(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?(?=\\s)`, "i"), (m) => {
    // "Read March 3 pages" is not a date.
    if (!/^\s(on|by|due)\s/i.test(m[0]) && !ENDS.test(text.slice(m.index + m[0].length))) return false;
    const at = (year: number) => `${year}-${String(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    let day = at(Number(m[3] ?? today.slice(0, 4)));
    if (!m[3] && day < today) day = at(Number(today.slice(0, 4)) + 1);
    if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return false;
    return due(day);
  });
  take(new RegExp(`\\s(?:on\\s+|by\\s+|due\\s+|next\\s+|this\\s+)?(${DAYS.map((d) => `${d}|${d.slice(0, 3)}`).join("|")})(?=\\s)`, "i"), (m) => {
    // "sun" and "sat" are also words, so short names need a hint.
    const short = m[1].length === 3;
    if (short && /^(sun|sat|wed)$/i.test(m[1]) && !/^\s(on|by|due|next|this)\s/i.test(m[0])) return false;
    return due(next(today, DAYS.findIndex((d) => d.startsWith(m[1].toLowerCase()))));
  });
  take(/\s(at\s+)?(?:(\d{1,2})(?::([0-5]\d))?\s?(am|pm)|([01]?\d|2[0-3]):([0-5]\d)|(noon))(?=\s)/i, (m) => {
    // "John 3:16" is not a time, but "at 3:16" is, and so is one next to a date.
    if (m[5] && !m[1] && !out.dueDate) return false;
    let hour = Number(m[2] ?? m[5] ?? 12);
    const minute = m[3] ?? m[6] ?? "00";
    if (m[4]) { if (hour < 1 || hour > 12) return false; hour = (hour % 12) + (m[4].toLowerCase() === "pm" ? 12 : 0); }
    const time = `${String(hour).padStart(2, "0")}:${minute}`;
    out.dueDate ??= time > now ? today : addDays(today, 1);
    if (repeatsFrom === today && time <= now) out.dueDate = addDays(today, 7); // "every friday 9am", typed on Friday afternoon
    out.remindAt = `${out.dueDate}T${time}`;
  });
  if (out.recurrence) {
    const given = out.dueDate;
    out.dueDate ??= today;
    while (out.recurrence.unit === "weekday" && [0, 6].includes(weekday(out.dueDate))) out.dueDate = addDays(out.dueDate, 1);
    if (given && out.remindAt && given !== out.dueDate) out.remindAt = out.dueDate + out.remindAt.slice(10);
  }
  out.title = text.replace(/\s+/g, " ").trim();
  return out;
}
