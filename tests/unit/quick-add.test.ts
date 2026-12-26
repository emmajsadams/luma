import { expect, test } from "vitest";
import { parseQuickAdd } from "../../lib/quick-add";
const read = (text: string) => parseQuickAdd(text, "2026-03-10", "12:00"); // a Tuesday
test.each([
  ["Pay rent friday 9am #Home !1", { title: "Pay rent", dueDate: "2026-03-13", remindAt: "2026-03-13T09:00", project: "Home", priority: 1 }],
  ["Water plants every 2 weeks", { title: "Water plants", dueDate: "2026-03-10", recurrence: { every: 2, unit: "week" } }],
  ["Trash out every monday 8:30pm", { title: "Trash out", dueDate: "2026-03-16", remindAt: "2026-03-16T20:30", recurrence: { every: 1, unit: "week" } }],
  ["Call mom tomorrow", { title: "Call mom", dueDate: "2026-03-11" }],
  ["Taxes by april 15th", { title: "Taxes", dueDate: "2026-04-15" }],
  ["Party jan 5", { title: "Party", dueDate: "2027-01-05" }],
  ["Refill at 9am", { title: "Refill", dueDate: "2026-03-11", remindAt: "2026-03-11T09:00" }],
  ["Stretch 3pm", { title: "Stretch", dueDate: "2026-03-10", remindAt: "2026-03-10T15:00" }],
  ["Pay rent !high", { title: "Pay rent", priority: 2 }],
  ["Dentist jan 5 2028", { title: "Dentist", dueDate: "2028-01-05" }],
  ["Dentist on sept 3 with Ana", { title: "Dentist with Ana", dueDate: "2026-09-03" }],
  ["Call the bank march 20 9am", { title: "Call the bank", dueDate: "2026-03-20", remindAt: "2026-03-20T09:00" }],
  ["Standup tomorrow 14:30", { title: "Standup", dueDate: "2026-03-11", remindAt: "2026-03-11T14:30" }],
  ["Leave at 15:30", { title: "Leave", dueDate: "2026-03-10", remindAt: "2026-03-10T15:30" }],
  ["Bins every tuesday 9am", { title: "Bins", dueDate: "2026-03-17", remindAt: "2026-03-17T09:00", recurrence: { every: 1, unit: "week" } }],
  ["Email Sam #\"People & Plans\"", { title: "Email Sam", project: "People & Plans" }],
])("%s", (text, expected) => expect(read(text)).toEqual(expected));
test.each(["Sit in the sun", "Buy 3 lamps", "Read chapter 12", "Fix bug #", "March to the store", "Meet at 25:00", "Pay feb 30 invoice", "Decorate 3 rooms", "Separate 2 piles", "Marinate 4 chickens", "Order marbles 12", "Review PR #26", "Read John 3:16", "Read March 3 pages"])("leaves ordinary words alone: %s", (text) => expect(read(text)).toEqual({ title: text }));

test("weekday repeats start on a weekday", () => {
  expect(parseQuickAdd("Stretch every weekday", "2026-03-14", "12:00").dueDate).toBe("2026-03-16");
  expect(parseQuickAdd("Stretch every weekday 9am", "2026-03-13", "12:00")).toMatchObject({ dueDate: "2026-03-16", remindAt: "2026-03-16T09:00" });
});
