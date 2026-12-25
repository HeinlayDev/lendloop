import { mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { categoryValidator, conditionValidator } from "./schema";
import { requireUser, getCurrentUser } from "./lib/auth";
import { todayUtc } from "./lib/dates";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;

function cleanText(value: string, max: number, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new ConvexError(`${field} is required.`);
  if (trimmed.length > max) throw new ConvexError(`${field} must be ${max} characters or fewer.`);
  return trimmed;
}

/** A tool is "on loan" when an approved loan has started and is not returned yet. */
async function isOnLoan(ctx: QueryCtx, toolId: Id<"tools">, today: string): Promise<boolean> {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.some((loan) => loan.startDate <= today);
}

/**
 * Public page (no sign-in). Data minimization: only name and category of
 * tools that are available right now. No owner, condition or description.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const tools = await ctx.db.query("tools").order("desc").take(100);
    const result: { _id: Id<"tools">; name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      if (!(await isOnLoan(ctx, tool._id, today))) {
        result.push({ _id: tool._id, name: tool.name, category: tool.category });
      }
    }
    return result;
  },
});

/** Signed-in view of all tools with availability, optionally filtered by category. */
export const listAll = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const today = todayUtc();
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").order("desc").collect();

    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get("users", tool.ownerId);
        return {
          ...tool,
          ownerName: owner?.name ?? "Unknown",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: tool.ownerId === me._id,
          available: !(await isOnLoan(ctx, tool._id, today)),
        };
      }),
    );
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const today = todayUtc();
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
    return await Promise.all(
      tools.map(async (tool) => ({ ...tool, available: !(await isOnLoan(ctx, tool._id, today)) })),
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id, // owner always comes from the token, never from the client
      name: cleanText(args.name, MAX_NAME, "Name"),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, MAX_DESCRIPTION, "Description"),
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, { toolId, ...fields }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    if (tool.ownerId !== me._id) throw new ConvexError("You can only edit your own tools.");
    await ctx.db.patch("tools", toolId, {
      name: cleanText(fields.name, MAX_NAME, "Name"),
      category: fields.category,
      condition: fields.condition,
      description: cleanText(fields.description, MAX_DESCRIPTION, "Description"),
    });
  },
});

/**
 * Owners delete their own tools; admins can remove any listing.
 * Open requests on the tool are cancelled so nobody waits on a tool that is gone.
 * A tool that is currently lent out can't be deleted until it comes back.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Tool not found.");
    const isOwner = tool.ownerId === me._id;
    if (!isOwner && me.role !== "admin") throw new ConvexError("You can only delete your own tools.");

    const approved = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
      .collect();
    if (approved.length > 0) {
      throw new ConvexError("This tool has an approved loan. Mark it returned first.");
    }

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    for (const loan of pending) {
      await ctx.db.patch("loans", loan._id, { status: "cancelled", decidedAt: Date.now() });
    }
    await ctx.db.delete("tools", toolId);
  },
});
