import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { firstName, requireAdmin, requireViewer } from "./lib/auth";
import { assertDay, daysBetween, earliestStart, hasStarted, overlaps, today } from "./lib/dates";
import type { NotificationEvent } from "./lib/validation";

const MAX_LOAN_DAYS = 30;

async function approvedOverlap(ctx: QueryCtx, toolId: Id<"tools">, range: { startDate: string; endDate: string }, except?: Id<"loans">) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.find((l) => l._id !== except && overlaps(l, range));
}

async function notify(ctx: MutationCtx, loanId: Id<"loans">, event: NotificationEvent) {
  await ctx.scheduler.runAfter(0, internal.automation.notifyRequestEvent, { loanId, event, attempt: 1 });
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, args) => {
    const me = await requireViewer(ctx);
    const startDate = assertDay(args.startDate, "Start date");
    const endDate = assertDay(args.endDate, "End date");
    if (startDate < earliestStart()) throw new ConvexError("The start date is in the past.");
    if (endDate < startDate) throw new ConvexError("The end date is before the start date.");
    if (daysBetween(startDate, endDate) >= MAX_LOAN_DAYS) throw new ConvexError(`Loans are limited to ${MAX_LOAN_DAYS} days.`);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.removedAt) throw new ConvexError("That listing no longer exists.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");
    if (await approvedOverlap(ctx, tool._id, { startDate, endDate })) {
      throw new ConvexError("The tool is already lent out for part of those dates.");
    }
    const mine = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).collect();
    if (mine.some((l) => l.toolId === tool._id && l.status === "requested")) {
      throw new ConvexError("You already have a pending request for this tool.");
    }
    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
      createdAt: Date.now(),
    });
    await notify(ctx, loanId, "requested");
    return loanId;
  },
});

async function loanForOwner(ctx: QueryCtx, me: Doc<"users">, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("That request no longer exists.");
  if (loan.ownerId !== me._id) throw new ConvexError("Only the tool's owner can do that.");
  return loan;
}

export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approved"), v.literal("declined")) },
  handler: async (ctx, { loanId, decision }) => {
    const me = await requireViewer(ctx);
    const loan = await loanForOwner(ctx, me, loanId);
    if (loan.status !== "requested") throw new ConvexError(`This request is already ${loan.status}.`);
    if (decision === "approved") {
      const tool = await ctx.db.get(loan.toolId);
      if (!tool || tool.removedAt) throw new ConvexError("That listing no longer exists.");
      if (loan.endDate < today()) throw new ConvexError("These dates have already passed. Decline it instead.");
      if (await approvedOverlap(ctx, loan.toolId, loan, loan._id)) {
        throw new ConvexError("You've already lent it out for part of those dates.");
      }
    }
    await ctx.db.patch(loanId, { status: decision, decidedAt: Date.now() });
    await notify(ctx, loanId, decision);
    if (decision === "approved") {
      // Other pending requests for overlapping dates can no longer be met: decline them now
      // instead of leaving those borrowers waiting.
      const pending = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "requested"))
        .collect();
      for (const other of pending.filter((p) => p._id !== loan._id && overlaps(p, loan))) {
        await ctx.db.patch(other._id, { status: "declined", decidedAt: Date.now() });
        await notify(ctx, other._id, "declined");
      }
    }
  },
});

// The borrower can withdraw a request or a booking that has not started; the owner can call off
// a booking that has not started (a pending request is declined instead). Once a loan has
// started, it ends by being returned.
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireViewer(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("That request no longer exists.");
    const isBorrower = loan.borrowerId === me._id;
    if (!isBorrower && loan.ownerId !== me._id) throw new ConvexError("You can only cancel your own requests and bookings.");
    const booking = loan.status === "approved" && !hasStarted(loan.startDate);
    if (loan.status === "approved" && !booking) throw new ConvexError("This loan has started. Mark it returned instead.");
    if (!isBorrower && loan.status === "requested") throw new ConvexError("Decline the request instead.");
    if (loan.status !== "requested" && !booking) throw new ConvexError(`This request is already ${loan.status}.`);
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await notify(ctx, loanId, isBorrower ? "cancelled" : "owner_cancelled");
  },
});

// The owner confirms the tool is back: they are the one who can see it on the shelf.
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireViewer(ctx);
    const loan = await loanForOwner(ctx, me, loanId);
    if (loan.status !== "approved") throw new ConvexError("Only an active loan can be marked returned.");
    if (!hasStarted(loan.startDate)) throw new ConvexError("This booking hasn't started yet. Cancel it instead.");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await notify(ctx, loanId, "returned");
  },
});

async function activity(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loanId)).collect();
  return events
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 3)
    .map((e) => ({
      kind: e.kind,
      event: e.kind === "request_notification" ? (e.key.split(":")[2] ?? null) : null,
      status: e.status,
      detail: e.status === "skipped" ? (e.detail ?? null) : null,
      at: e.updatedAt,
      attempts: e.attempts,
    }));
}

// One loan as one of its two parties sees it. `withContact` adds the other person's email,
// and only once the loan is approved: that is when two neighbours need to arrange the handover.
async function describe(ctx: QueryCtx, loan: Doc<"loans">, counterpart: Id<"users">, withContact = false) {
  const tool = await ctx.db.get(loan.toolId);
  const other = await ctx.db.get(counterpart);
  const day = today();
  return {
    _id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    toolRemoved: !!tool?.removedAt,
    started: loan.status === "approved" && hasStarted(loan.startDate),
    contactEmail: withContact && loan.status === "approved" ? (other?.email ?? null) : null,
    // The Trusted Lender badge describes someone as a lender, so it only shows when the other
    // person on this loan is the one lending.
    counterpart: other
      ? { firstName: firstName(other), trustedLender: counterpart === loan.ownerId && other.trustedLender }
      : null,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdueDays: loan.status === "approved" && loan.endDate < day ? daysBetween(loan.endDate, day) : 0,
    createdAt: loan.createdAt,
    activity: await activity(ctx, loan._id),
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireViewer(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").collect();
    return Promise.all(loans.map((l) => describe(ctx, l, l.ownerId, true)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireViewer(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).order("desc").collect();
    return Promise.all(loans.map((l) => describe(ctx, l, l.borrowerId, true)));
  },
});

// Admin: every loan with both parties' first names.
export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return Promise.all(
      loans.map(async (l) => {
        const row = await describe(ctx, l, l.borrowerId);
        const owner = await ctx.db.get(l.ownerId);
        return { ...row, borrower: row.counterpart, owner: owner ? { firstName: firstName(owner) } : null };
      }),
    );
  },
});
