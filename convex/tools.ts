import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { firstName, isAdmin, requireViewer, viewer } from "./lib/auth";
import { hasStarted, today } from "./lib/dates";
import { category, cleanText, condition } from "./lib/validation";

// A tool is out on loan once an approved loan has started and until it is marked returned.
// A loan approved for future dates (a booking) does not hide the tool today.
async function activeLoan(ctx: QueryCtx, toolId: Id<"tools">) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.find((l) => hasStarted(l.startDate)) ?? null;
}

// Public landing page: name and category of tools that are free right now. No owner, no
// description, no ids: nothing about a neighbour leaves the server before they sign in.
export const publicAvailable = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const out: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const t of tools) {
      if (t.removedAt || (await activeLoan(ctx, t._id))) continue;
      out.push({ name: t.name, category: t.category });
    }
    return out;
  },
});

// Signed-in board: every live tool with availability, optionally one category.
export const board = query({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const me = await requireViewer(ctx);
    const tools = args.category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", args.category!)).collect()
      : await ctx.db.query("tools").collect();
    const day = today();
    const rows = [];
    for (const t of tools.filter((t) => !t.removedAt)) {
      const owner = await ctx.db.get(t.ownerId);
      const loan = await activeLoan(ctx, t._id);
      rows.push({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        isMine: t.ownerId === me._id,
        owner: owner ? { firstName: firstName(owner), trustedLender: owner.trustedLender } : null,
        availability: loan ? "on_loan" : "available",
        backOn: loan && loan.endDate >= day ? loan.endDate : null,
        createdAt: t.createdAt,
      } as const);
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await viewer(ctx);
    if (!me) return [];
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
    const rows = [];
    for (const t of tools.filter((t) => !t.removedAt)) {
      const loans = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "requested"))
        .collect();
      rows.push({ ...t, pendingRequests: loans.length, onLoan: !!(await activeLoan(ctx, t._id)) });
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

const toolFields = {
  name: v.string(),
  category,
  condition,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireViewer(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: cleanText(args.name, "name"),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "description"),
      createdAt: Date.now(),
    });
  },
});

async function ownTool(ctx: QueryCtx, me: Doc<"users">, toolId: Id<"tools">) {
  const tool = await ctx.db.get(toolId);
  if (!tool || tool.removedAt) throw new ConvexError("That listing no longer exists.");
  if (tool.ownerId !== me._id) throw new ConvexError("You can only change your own listings.");
  return tool;
}

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireViewer(ctx);
    await ownTool(ctx, me, toolId);
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, "name"),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "description"),
    });
  },
});

// Owners delete their own listing; admins can remove any. A tool that is out on loan cannot be
// deleted by its owner (it still has to come back). Pending requests and loans approved for
// later dates are cancelled, and each borrower is told the listing was removed.
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireViewer(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt) throw new ConvexError("That listing no longer exists.");
    const admin = await isAdmin(ctx);
    if (tool.ownerId !== me._id && !admin) throw new ConvexError("You can only delete your own listings.");
    if (!admin && (await activeLoan(ctx, toolId))) {
      throw new ConvexError("This tool is out on loan. Mark it returned before deleting it.");
    }
    await ctx.db.patch(toolId, { removedAt: Date.now(), removedBy: me._id });
    const affected = [
      ...(await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
        .collect()),
      ...(await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
        .collect()).filter((l) => !hasStarted(l.startDate)),
    ];
    for (const loan of affected) {
      await ctx.db.patch(loan._id, { status: "cancelled", decidedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.automation.notifyRequestEvent, {
        loanId: loan._id,
        event: "listing_removed",
        attempt: 1,
      });
    }
  },
});
