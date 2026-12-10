import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { firstName } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { signatureHeaders } from "./lib/signing";
import { EVENT_STATUS, notificationEvent } from "./lib/validation";

const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 30_000;
const TIMEOUT_MS = 10_000;

// The smallest payload n8n needs to write one message: who to tell, which tool, which dates,
// what happened. No ids of other users, no descriptions, no history.
export const requestEventPayload = internalQuery({
  args: { loanId: v.id("loans"), event: notificationEvent },
  handler: async (ctx, { loanId, event }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    if (loan.status !== EVENT_STATUS[event]) return { superseded: true as const };
    const tool = await ctx.db.get(loan.toolId);
    const owner = await ctx.db.get(loan.ownerId);
    const borrower = await ctx.db.get(loan.borrowerId);
    if (!tool || !owner || !borrower) return null;
    // The owner hears about new and withdrawn requests; the borrower about everything else,
    // including a booking the owner called off and a listing being removed.
    const toOwner = event === "requested" || event === "cancelled";
    const recipient = toOwner ? owner : borrower;
    const actor = toOwner ? borrower : owner;
    const payload = {
      eventId: `${loanId}:${event}`,
      type: "loan.status_changed" as const,
      event,
      loanId,
      toolName: tool.name,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: firstName(recipient), email: recipient.email ?? null },
      actorFirstName: firstName(actor),
    };
    return { superseded: false as const, payload };
  },
});

export const recordEvent = internalMutation({
  args: {
    loanId: v.id("loans"),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    key: v.string(),
    status: v.union(v.literal("pending"), v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    attempts: v.number(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", args.key)).unique();
    const row = { ...args, detail: args.detail?.slice(0, 200), updatedAt: Date.now() };
    if (existing) {
      if (existing.status === "sent") return { duplicate: true };
      await ctx.db.patch(existing._id, row);
      return { duplicate: false };
    }
    await ctx.db.insert("automationEvents", row);
    return { duplicate: false };
  },
});

// Convex -> n8n. Signed POST to the request-notification webhook. Each attempt is recorded as
// pending before the call and the call times out, so a hung or dead webhook always ends on the
// loan as "failed" after the last retry instead of disappearing.
export const notifyRequestEvent = internalAction({
  args: { loanId: v.id("loans"), event: notificationEvent, attempt: v.number() },
  handler: async (ctx, { loanId, event, attempt }) => {
    const key = `notify:${loanId}:${event}`;
    const base = { loanId, kind: "request_notification" as const, key, attempts: attempt };
    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.N8N_WEBHOOK_SIGNING_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.recordEvent, { ...base, status: "skipped", detail: "n8n webhook not configured" });
      return;
    }
    const found = await ctx.runQuery(internal.automation.requestEventPayload, { loanId, event });
    if (!found) return;
    if (found.superseded) {
      await ctx.runMutation(internal.automation.recordEvent, { ...base, status: "skipped", detail: "superseded" });
      return;
    }
    const body = JSON.stringify(found.payload);
    const { duplicate } = await ctx.runMutation(internal.automation.recordEvent, { ...base, status: "pending" });
    if (duplicate) return;
    let failure: string | null = null;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { method: "POST", headers: await signatureHeaders(secret, body), body, signal: abort.signal });
      if (!res.ok) failure = `n8n answered ${res.status}`;
    } catch (err) {
      failure = abort.signal.aborted ? `no answer within ${TIMEOUT_MS / 1000}s` : `network error: ${(err as Error).message}`;
    } finally {
      clearTimeout(timer);
    }
    if (!failure) {
      await ctx.runMutation(internal.automation.recordEvent, { ...base, status: "sent" });
      return;
    }
    const last = attempt >= MAX_ATTEMPTS;
    await ctx.runMutation(internal.automation.recordEvent, { ...base, status: last ? "failed" : "pending", detail: failure });
    if (!last) {
      await ctx.scheduler.runAfter(BASE_DELAY_MS * 2 ** (attempt - 1), internal.automation.notifyRequestEvent, {
        loanId,
        event,
        attempt: attempt + 1,
      });
    }
  },
});

// n8n -> Convex: what the daily reminder workflow fetches. Only active loans past their end date
// that have not already had a reminder sent for this day, so a second run sends nothing twice.
export const overdueLoans = internalQuery({
  args: { asOf: v.string() },
  handler: async (ctx, { asOf }) => {
    const loans = ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", asOf));
    const out = [];
    for await (const loan of loans) {
      if (out.length >= 500) break;
      const sent = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("key", `reminder:${loan._id}:${asOf}`))
        .unique();
      if (sent?.status === "sent") continue;
      const tool = await ctx.db.get(loan.toolId);
      const borrower = await ctx.db.get(loan.borrowerId);
      const owner = await ctx.db.get(loan.ownerId);
      if (!tool || !borrower || !owner) continue;
      out.push({
        loanId: loan._id,
        toolName: tool.name,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, asOf),
        borrower: { firstName: firstName(borrower), email: borrower.email ?? null },
        owner: { firstName: firstName(owner) },
      });
    }
    return out;
  },
});

// n8n -> Convex write-back. Keyed on loan and reminder day, so a retried or replayed call
// updates the same row and never records a second reminder.
export const recordReminder = internalMutation({
  args: {
    loanId: v.id("loans"),
    reminderDate: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { loanId, reminderDate, status, detail }): Promise<{ duplicate: boolean }> => {
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new Error("unknown loan");
    const key = `reminder:${loanId}:${reminderDate}`;
    const existing = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (existing?.status === "sent") return { duplicate: true };
    const row = {
      loanId,
      kind: "overdue_reminder" as const,
      key,
      status,
      attempts: (existing?.attempts ?? 0) + 1,
      detail: detail?.slice(0, 200),
      updatedAt: Date.now(),
    };
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("automationEvents", row);
    return { duplicate: false };
  },
});
