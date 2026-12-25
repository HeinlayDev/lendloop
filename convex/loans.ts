import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireUser, requireAdmin } from "./lib/auth";
import { isValidDate, rangesOverlap, todayUtc } from "./lib/dates";

const MAX_LOAN_DAYS = 30;

export type LoanEvent = "requested" | "approved" | "declined" | "cancelled" | "returned";

/** Tell n8n about a change. Runs after this mutation commits, so a failed webhook never blocks the user. */
async function notify(ctx: MutationCtx, loanId: Id<"loans">, event: LoanEvent) {
  await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, { loanId, event, attempt: 1 });
}

async function hasApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
  ignoreLoanId?: Id<"loans">,
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.some(
    (loan) => loan._id !== ignoreLoanId && rangesOverlap(loan.startDate, loan.endDate, startDate, endDate),
  );
}

/** Add the names and automation history the UI shows next to each loan. */
async function withDetails(ctx: QueryCtx, loans: Doc<"loans">[]) {
  const today = todayUtc();
  return await Promise.all(
    loans.map(async (loan) => {
      const [tool, owner, borrower, events] = await Promise.all([
        ctx.db.get("tools", loan.toolId),
        ctx.db.get("users", loan.ownerId),
        ctx.db.get("users", loan.borrowerId),
        ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
          .order("desc")
          .take(5),
      ]);
      return {
        ...loan,
        toolName: tool?.name ?? "(deleted tool)",
        ownerName: owner?.name ?? "Unknown",
        borrowerName: borrower?.name ?? "Unknown",
        overdue: loan.status === "approved" && loan.endDate < today,
        automation: events.map((e) => ({
          _id: e._id,
          kind: e.kind,
          status: e.status,
          channel: e.channel,
          occurredAt: e.occurredAt,
        })),
      };
    }),
  );
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");

    if (!isValidDate(startDate) || !isValidDate(endDate)) throw new ConvexError("Please pick valid dates.");
    if (startDate < todayUtc()) throw new ConvexError("The start date can't be in the past.");
    if (endDate < startDate) throw new ConvexError("The end date must be on or after the start date.");
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
    if (days > MAX_LOAN_DAYS) throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);

    if (await hasApprovedOverlap(ctx, toolId, startDate, endDate)) {
      throw new ConvexError("The tool is already lent out for some of those dates.");
    }
    const myOpen = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    if (myOpen.some((loan) => loan.borrowerId === me._id)) {
      throw new ConvexError("You already have an open request for this tool.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await notify(ctx, loanId, "requested");
    return loanId;
  },
});

/** Only the tool's owner can approve or decline, and only while the request is pending. */
export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approved"), v.literal("declined")) },
  handler: async (ctx, { loanId, decision }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) throw new ConvexError("Request not found.");
    if (loan.ownerId !== me._id) throw new ConvexError("Only the tool's owner can do this.");
    if (loan.status !== "pending") throw new ConvexError("This request was already handled.");
    if (decision === "approved" && (await hasApprovedOverlap(ctx, loan.toolId, loan.startDate, loan.endDate, loanId))) {
      throw new ConvexError("You already approved another loan for those dates.");
    }
    await ctx.db.patch("loans", loanId, { status: decision, decidedAt: Date.now() });
    await notify(ctx, loanId, decision);
  },
});

/** The borrower can withdraw a request before the owner decides. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) throw new ConvexError("Request not found.");
    if (loan.borrowerId !== me._id) throw new ConvexError("Only the borrower can cancel this request.");
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be cancelled.");
    await ctx.db.patch("loans", loanId, { status: "cancelled", decidedAt: Date.now() });
    await notify(ctx, loanId, "cancelled");
  },
});

/** The owner confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) throw new ConvexError("Loan not found.");
    if (loan.ownerId !== me._id) throw new ConvexError("Only the tool's owner can mark it returned.");
    if (loan.status !== "approved") throw new ConvexError("Only approved loans can be marked returned.");
    await ctx.db.patch("loans", loanId, { status: "returned", returnedAt: Date.now() });
    await notify(ctx, loanId, "returned");
  },
});

/** "My requests": things I asked to borrow. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await withDetails(ctx, loans);
  },
});

/** "Incoming requests": requests and loans on my tools. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(100);
    return await withDetails(ctx, loans);
  },
});

/** Admin: every loan in the system. */
export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await withDetails(ctx, loans);
  },
});
