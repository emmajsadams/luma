import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const status = v.union(v.literal("todo"), v.literal("in_progress"), v.literal("done"));
export const recurrence = v.object({
  every: v.number(),
  unit: v.union(v.literal("day"), v.literal("weekday"), v.literal("week"), v.literal("month")),
});

export const eventRecurrence = v.object({
  every: v.number(),
  unit: v.union(v.literal("day"), v.literal("weekday"), v.literal("week"), v.literal("month"), v.literal("year")),
  until: v.optional(v.string()), // last date it may start on
});

export default defineSchema({
  // All-day events use dates, and end is the last day. Timed events use local times in timeZone.
  events: defineTable({
    owner: v.string(),
    title: v.string(),
    description: v.string(),
    location: v.string(),
    allDay: v.boolean(),
    start: v.string(),
    end: v.string(),
    timeZone: v.string(),
    recurrence: v.optional(eventRecurrence),
    trashedAt: v.optional(v.number()),
    updatedAt: v.number(),
    version: v.number(),
    requestKey: v.optional(v.string()),
  })
    .index("by_owner", ["owner", "trashedAt"])
    .index("by_request", ["owner", "requestKey"]),

  // Read-only calendar links. Only a hash of the secret in the link is stored.
  calendarFeeds: defineTable({
    hash: v.string(),
    owner: v.string(),
    name: v.string(),
    includeTasks: v.boolean(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  }).index("by_hash", ["hash"]).index("by_owner", ["owner"]),

  tasks: defineTable({
    owner: v.string(),
    title: v.string(),
    description: v.string(),
    status,
    priority: v.number(), // 1 urgent … 4 none
    dueDate: v.optional(v.string()), // date-only YYYY-MM-DD
    remindAt: v.optional(v.string()), // YYYY-MM-DDTHH:MM on the owner's clock, wherever they are
    recurrence: v.optional(recurrence),
    project: v.optional(v.string()),
    labels: v.array(v.string()),
    parentId: v.optional(v.id("tasks")),
    noteIds: v.array(v.id("notes")),
    completedAt: v.optional(v.number()),
    trashedAt: v.optional(v.number()),
    updatedAt: v.number(),
    version: v.number(),
    requestKey: v.optional(v.string()),
    searchText: v.string(),
  })
    .index("by_owner", ["owner", "trashedAt"])
    .index("by_request", ["owner", "requestKey"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["owner", "trashedAt"] }),

  notes: defineTable({
    owner: v.string(),
    title: v.string(),
    body: v.string(), // Markdown; sanitize when rendering
    folder: v.optional(v.string()),
    tags: v.array(v.string()),
    pinned: v.optional(v.boolean()),
    trashedAt: v.optional(v.number()),
    updatedAt: v.number(),
    version: v.number(),
    requestKey: v.optional(v.string()),
    searchText: v.string(),
  })
    .index("by_owner", ["owner", "trashedAt", "updatedAt"])
    .index("by_request", ["owner", "requestKey"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["owner", "trashedAt"] }),

  // What lists show of each note. Reading whole notes for a list would hit Convex's per-query size limit after a few long ones.
  noteCards: defineTable({
    owner: v.string(),
    noteId: v.id("notes"),
    title: v.string(),
    folder: v.optional(v.string()),
    tags: v.array(v.string()),
    preview: v.string(),
    pinned: v.optional(v.boolean()),
    links: v.optional(v.array(v.string())), // ids of notes its text links to
    trashedAt: v.optional(v.number()),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_owner", ["owner", "trashedAt", "updatedAt"]).index("by_note", ["noteId"]),

  // Images and other files shown in notes. The bytes are in Convex file storage.
  files: defineTable({
    owner: v.string(),
    storageId: v.id("_storage"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    hash: v.string(), // SHA-256, so adding the same file twice keeps one copy
  }).index("by_owner", ["owner"]).index("by_hash", ["owner", "hash"]).index("by_storage", ["storageId"]),

  handoffs: defineTable({
    owner: v.string(),
    goal: v.string(),
    summary: v.string(),
    decisions: v.array(v.string()),
    nextSteps: v.array(v.string()),
    openQuestions: v.array(v.string()),
    taskIds: v.array(v.id("tasks")),
    noteIds: v.array(v.id("notes")),
    from: v.string(),
    status: v.union(v.literal("open"), v.literal("closed")),
    outcome: v.optional(v.string()),
    requestKey: v.optional(v.string()),
  })
    .index("by_owner", ["owner", "status"])
    .index("by_request", ["owner", "requestKey"]),

  // Append-only history: which client changed what.
  activity: defineTable({
    owner: v.string(),
    actor: v.string(),
    action: v.string(),
    itemId: v.string(),
    title: v.string(),
  }).index("by_owner", ["owner"]),

  // One per connected client. Only a hash is stored, so a leaked database does not leak access.
  accessTokens: defineTable({
    hash: v.string(),
    subject: v.string(),
    name: v.string(),
    timeZone: v.string(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  }).index("by_hash", ["hash"]),
});
