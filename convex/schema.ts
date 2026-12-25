import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Shared value lists. Keeping them here means the UI and the backend
// validate against the same set of categories and conditions.
export const CATEGORIES = ["power_tools", "hand_tools", "garden", "kitchen", "camping", "other"] as const;
export const CONDITIONS = ["new", "good", "fair", "worn"] as const;

export const categoryValidator = v.union(...CATEGORIES.map((c) => v.literal(c)));
export const conditionValidator = v.union(...CONDITIONS.map((c) => v.literal(c)));

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export default defineSchema({
  // One row per signed-in person. Created on first sign-in from the Clerk token.
  users: defineTable({
    tokenIdentifier: v.string(), // stable id from Clerk, never shown in the UI
    name: v.string(),
    email: v.optional(v.string()), // only used to deliver notifications
    role: v.union(v.literal("admin"), v.literal("user")),
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  // A borrow request. It becomes a loan once the owner approves it.
  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"), // copied from the tool so we can index "incoming requests"
    borrowerId: v.id("users"),
    startDate: v.string(), // "YYYY-MM-DD"
    endDate: v.string(), // "YYYY-MM-DD", inclusive
    status: loanStatusValidator,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  // Everything the automations did, shown on each loan (bonus requirement).
  // idempotencyKey is unique per real-world action, so a retried write-back
  // from n8n finds the existing row instead of creating a duplicate.
  automationEvents: defineTable({
    loanId: v.id("loans"),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    status: v.union(v.literal("sent"), v.literal("failed")),
    idempotencyKey: v.string(),
    channel: v.string(), // e.g. "mock-log", "email"
    detail: v.optional(v.string()),
    occurredAt: v.number(),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_kind_loan", ["kind", "loanId"]),
});
