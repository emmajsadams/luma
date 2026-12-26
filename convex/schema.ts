import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const status = v.union(v.literal("todo"), v.literal("in_progress"), v.literal("done"));
export const recurrence = v.object({
  every: v.number(),
  unit: v.union(v.literal("day"), v.literal("weekday"), v.literal("week"), v.literal("month")),
});

export default defineSchema({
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
    trashedAt: v.optional(v.number()),
    updatedAt: v.number(),
    version: v.number(),
    requestKey: v.optional(v.string()),
    searchText: v.string(),
  })
    .index("by_owner", ["owner", "trashedAt", "updatedAt"])
    .index("by_request", ["owner", "requestKey"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["owner", "trashedAt"] }),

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
