// Internal functions used by the n8n integration (notify.ts and http.ts).
// None of these can be called from the browser.
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { daysBetween, todayUtc } from "./lib/dates";

/**
 * The minimum the notification workflow needs: who to tell, a first name,
 * the tool name and the dates. No ids of Clerk accounts, no other users' data.
 */
export const loanEventPayload = internalQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) return null;
    const [tool, owner, borrower] = await Promise.all([
      ctx.db.get("tools", loan.toolId),
      ctx.db.get("users", loan.ownerId),
      ctx.db.get("users", loan.borrowerId),
    ]);
    // A new request goes to the owner; every later change goes to the borrower.
    const recipient = loan.status === "pending" ? owner : borrower;
    if (!recipient) return null;
    return {
      loanId: loan._id,
      status: loan.status,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: recipient.name, email: recipient.email ?? null },
    };
  },
});

/** Approved loans whose end date has passed, minus those already reminded today. */
export const overdueLoans = internalQuery({
  args: { date: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const today = args.date ?? todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(200);

    const result = [];
    for (const loan of loans) {
      const reminderKey = `overdue:${loan._id}:${today}`;
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", reminderKey))
        .first();
      if (already?.status === "sent") continue;

      const [tool, borrower] = await Promise.all([ctx.db.get("tools", loan.toolId), ctx.db.get("users", loan.borrowerId)]);
      if (!borrower) continue;
      result.push({
        loanId: loan._id,
        reminderKey,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { firstName: borrower.name, email: borrower.email ?? null },
      });
    }
    return { date: today, loans: result };
  },
});

/**
 * Write-back from n8n (or a failed delivery from notify.ts). Idempotent:
 * the same idempotencyKey always maps to one row, so retries can't create
 * duplicates. A later "sent" replaces an earlier "failed" for the same key.
 */
export const recordEvent = internalMutation({
  args: {
    loanId: v.id("loans"),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    status: v.union(v.literal("sent"), v.literal("failed")),
    idempotencyKey: v.string(),
    channel: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loan = await ctx.db.get("loans", args.loanId);
    if (!loan) return { result: "unknown_loan" as const };

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .first();

    if (existing) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationEvents", existing._id, { status: "sent", channel: args.channel, occurredAt: Date.now(), detail: args.detail });
        return { result: "updated" as const, id: existing._id };
      }
      return { result: "duplicate" as const, id: existing._id };
    }

    const id = await ctx.db.insert("automationEvents", {
      ...args,
      detail: args.detail?.slice(0, 200),
      occurredAt: Date.now(),
    });
    return { result: "created" as const, id };
  },
});
