/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { hasStarted, today } from "./lib/dates";
import { signatureHeaders, verifySignature } from "./lib/signing";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const day = (offset: number) => today(Date.now() + offset * 86_400_000);
const drill = { name: "Cordless drill", category: "power_tools", condition: "good", description: "18V, two batteries" } as const;

async function world() {
  vi.useFakeTimers();
  vi.stubEnv("ADMIN_EMAILS", "admin@lendloop.test");
  const t = convexTest(schema, modules);
  const as = (subject: string, name: string, email: string) =>
    t.withIdentity({ subject, issuer: "https://clerk.test", name, email, emailVerified: true });
  const ana = as("ana", "Ana Reyes", "ana@example.com");
  const ben = as("ben", "Ben Cruz", "ben@example.com");
  const cy = as("cy", "Cy Lim", "cy@example.com");
  const admin = as("admin", "Ada Admin", "admin@lendloop.test");
  for (const u of [ana, ben, cy, admin]) await u.mutation(api.users.store, {});
  return { t, ana, ben, cy, admin };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("roles and ownership are enforced in Convex", () => {
  test("ADMIN_EMAILS promotes on sign-in; everyone else is a user", async () => {
    const { ana, admin } = await world();
    expect((await admin.query(api.users.me, {}))?.role).toBe("admin");
    expect((await ana.query(api.users.me, {}))?.role).toBe("user");
  });

  test("signed-out callers get nothing but the public list", async () => {
    const { t, ana } = await world();
    await ana.mutation(api.tools.create, drill);
    await expect(t.query(api.tools.board, {})).rejects.toThrow(/Sign in/);
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow(/Sign in/);
  });

  test("a user cannot edit or delete someone else's listing", async () => {
    const { ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    await expect(ben.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" })).rejects.toThrow(/own listings/);
    await expect(ben.mutation(api.tools.remove, { toolId })).rejects.toThrow(/own listings/);
    await ana.mutation(api.tools.update, { toolId, ...drill, name: "Cordless drill (18V)" });
  });

  test("an admin can remove any listing; that cancels its pending requests", async () => {
    const { t, ana, ben, admin } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(3) });
    await admin.mutation(api.tools.remove, { toolId });
    const loan = await t.run((ctx) => ctx.db.get(loanId));
    expect(loan?.status).toBe("cancelled");
    expect(await ana.query(api.tools.mine, {})).toHaveLength(0);
  });

  test("only the tool's owner can approve, decline or mark returned", async () => {
    const { ana, ben, cy } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(0), endDate: day(2) });
    await expect(ben.mutation(api.loans.decide, { loanId, decision: "approved" })).rejects.toThrow(/owner/);
    await expect(cy.mutation(api.loans.decide, { loanId, decision: "declined" })).rejects.toThrow(/owner/);
    await ana.mutation(api.loans.decide, { loanId, decision: "approved" });
    await expect(ben.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/owner/);
    await ana.mutation(api.loans.markReturned, { loanId });
  });

  test("no borrowing your own tool, no past dates, no double-booking", async () => {
    const { ana, ben, cy } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    await expect(ana.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) })).rejects.toThrow(/own tool/);
    await expect(ben.mutation(api.loans.request, { toolId, startDate: day(-2), endDate: day(2) })).rejects.toThrow(/past/);
    const first = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(4) });
    const second = await cy.mutation(api.loans.request, { toolId, startDate: day(3), endDate: day(5) });
    await ana.mutation(api.loans.decide, { loanId: first, decision: "approved" });
    await expect(ana.mutation(api.loans.decide, { loanId: second, decision: "approved" })).rejects.toThrow(/already declined/);
    await expect(cy.mutation(api.loans.request, { toolId, startDate: day(2), endDate: day(3) })).rejects.toThrow(/already lent/);
  });

  test("admin-only views and the Trusted Lender flag reject regular users", async () => {
    const { ana, admin } = await world();
    await ana.mutation(api.tools.create, drill);
    await expect(ana.query(api.loans.all, {})).rejects.toThrow(/admin/);
    await expect(ana.query(api.users.lenders, {})).rejects.toThrow(/admin/);
    const [lender] = await admin.query(api.users.lenders, {});
    await expect(ana.mutation(api.users.setTrustedLender, { userId: lender._id, trusted: true })).rejects.toThrow(/admin/);
    await admin.mutation(api.users.setTrustedLender, { userId: lender._id, trusted: true });
    expect((await ana.query(api.users.me, {}))?.trustedLender).toBe(true);
  });
});

describe("data minimisation", () => {
  test("the public list shows name and category of free tools only", async () => {
    const { t, ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    await ana.mutation(api.tools.create, { ...drill, name: "Tent", category: "camping" });
    expect(await t.query(api.tools.publicAvailable, {})).toEqual(
      expect.arrayContaining([{ name: "Cordless drill", category: "power_tools" }, { name: "Tent", category: "camping" }]),
    );
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(0), endDate: day(2) });
    await ana.mutation(api.loans.decide, { loanId, decision: "approved" });
    const pub = await t.query(api.tools.publicAvailable, {});
    expect(pub).toEqual([{ name: "Tent", category: "camping" }]);
    expect(Object.keys(pub[0]).sort()).toEqual(["category", "name"]);
  });
});

describe("Convex -> n8n request notifications", () => {
  test("signed, minimal payload to the right person", async () => {
    const { t, ana, ben } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop/request-events");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "test-outbound-secret");
    const calls: { headers: Record<string, string>; body: string }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: init.body as string });
      return new Response("ok", { status: 200 });
    });
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0];
    const check = await verifySignature("test-outbound-secret", headers["X-LendLoop-Timestamp"], headers["X-LendLoop-Signature"], body);
    expect(check.ok).toBe(true);
    const payload = JSON.parse(body);
    expect(Object.keys(payload).sort()).toEqual(
      ["actorFirstName", "endDate", "event", "eventId", "loanId", "recipient", "startDate", "toolName", "type"].sort(),
    );
    expect(payload.recipient).toEqual({ firstName: "Ana", email: "ana@example.com" });
    expect(payload.actorFirstName).toBe("Ben");
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toMatchObject([{ loanId, status: "sent", attempts: 1 }]);
  });

  test("a failing webhook is retried with backoff and ends visible as failed", async () => {
    const { t, ana, ben } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop/request-events");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "test-outbound-secret");
    let hits = 0;
    vi.stubGlobal("fetch", async () => {
      hits++;
      return new Response("down", { status: 503 });
    });
    const toolId = await ana.mutation(api.tools.create, drill);
    await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(hits).toBe(5);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: 5, detail: "n8n answered 503" });
  });
});

describe("n8n -> Convex HTTP endpoints", () => {
  async function overdueLoan() {
    const w = await world();
    const toolId = await w.ana.mutation(api.tools.create, drill);
    const [ben] = await w.t.run((ctx) => ctx.db.query("users").collect().then((u) => u.filter((x) => x.name === "Ben Cruz")));
    const [ana] = await w.t.run((ctx) => ctx.db.query("users").collect().then((u) => u.filter((x) => x.name === "Ana Reyes")));
    const loanId: Id<"loans"> = await w.t.run((ctx) =>
      ctx.db.insert("loans", {
        toolId, ownerId: ana._id, borrowerId: ben._id, startDate: day(-6), endDate: day(-2), status: "approved", createdAt: Date.now(),
      }),
    );
    vi.stubEnv("AUTOMATION_API_SECRET", "test-inbound-secret");
    return { ...w, loanId };
  }

  test("unsigned, forged and stale requests are rejected", async () => {
    const { t } = await overdueLoan();
    const body = JSON.stringify({ asOf: day(0) });
    expect((await t.fetch("/automation/overdue-loans", { method: "POST", body })).status).toBe(401);
    const forged = await signatureHeaders("wrong-secret", body);
    expect((await t.fetch("/automation/overdue-loans", { method: "POST", body, headers: forged })).status).toBe(401);
    const stale = await signatureHeaders("test-inbound-secret", body, Date.now() - 10 * 60_000);
    expect((await t.fetch("/automation/overdue-loans", { method: "POST", body, headers: stale })).status).toBe(401);
  });

  test("a signed fetch returns overdue loans with only reminder fields", async () => {
    const { t, loanId } = await overdueLoan();
    const body = JSON.stringify({ asOf: day(0) });
    const res = await t.fetch("/automation/overdue-loans", { method: "POST", body, headers: await signatureHeaders("test-inbound-secret", body) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.loans).toEqual([
      {
        loanId,
        toolName: "Cordless drill",
        endDate: day(-2),
        daysOverdue: 2,
        borrower: { firstName: "Ben", email: "ben@example.com" },
        owner: { firstName: "Ana" },
      },
    ]);
  });

  test("the reminder write-back is idempotent", async () => {
    const { t, loanId } = await overdueLoan();
    const send = async () => {
      const body = JSON.stringify({ loanId, reminderDate: day(0), status: "sent" });
      const res = await t.fetch("/automation/reminder-status", { method: "POST", body, headers: await signatureHeaders("test-inbound-secret", body) });
      return res.json();
    };
    expect(await send()).toEqual({ ok: true, duplicate: false });
    expect(await send()).toEqual({ ok: true, duplicate: true });
    const reminders = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(reminders.filter((r) => r.kind === "overdue_reminder")).toHaveLength(1);
  });

  test("the overdue query only returns active loans past their end date", async () => {
    const { t, loanId } = await overdueLoan();
    await t.run((ctx) => ctx.db.patch(loanId, { status: "returned" }));
    expect(await t.query(internal.automation.overdueLoans, { asOf: day(0) })).toEqual([]);
  });
});

describe("edge cases: bookings, notices, dates, roles and timeouts", () => {
  test("a loan approved for later dates does not hide the tool today", async () => {
    const { t, ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(5), endDate: day(7) });
    await ana.mutation(api.loans.decide, { loanId, decision: "approved" });
    expect(await t.query(api.tools.publicAvailable, {})).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
    const [row] = await ben.query(api.tools.board, {});
    expect(row.availability).toBe("available");
  });

  test("removing a listing tells each affected borrower, and cancels future approved loans", async () => {
    const { t, ana, ben, cy, admin } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "s");
    const sent: { event: string; recipient: { firstName: string } }[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response("ok");
    });
    const toolId = await ana.mutation(api.tools.create, drill);
    const later = await ben.mutation(api.loans.request, { toolId, startDate: day(5), endDate: day(6) });
    await ana.mutation(api.loans.decide, { loanId: later, decision: "approved" });
    const pending = await cy.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    sent.length = 0;
    await admin.mutation(api.tools.remove, { toolId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sent.map((e) => `${e.event}->${e.recipient.firstName}`).sort()).toEqual(["listing_removed->Ben", "listing_removed->Cy"]);
    const loans = await t.run(async (ctx) => [await ctx.db.get(later), await ctx.db.get(pending)]);
    expect(loans.map((l) => l?.status)).toEqual(["cancelled", "cancelled"]);
  });

  test("approving a request declines the overlapping pending ones", async () => {
    const { t, ana, ben, cy, admin } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const a = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(3) });
    const b = await cy.mutation(api.loans.request, { toolId, startDate: day(2), endDate: day(4) });
    const c = await admin.mutation(api.loans.request, { toolId, startDate: day(10), endDate: day(11) });
    await ana.mutation(api.loans.decide, { loanId: a, decision: "approved" });
    const statuses = await t.run(async (ctx) => Promise.all([a, b, c].map(async (id) => (await ctx.db.get(id))?.status)));
    expect(statuses).toEqual(["approved", "declined", "requested"]);
  });

  test("a request whose dates have passed cannot be approved", async () => {
    const { t, ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.run((ctx) => ctx.db.patch(loanId, { startDate: day(-6), endDate: day(-4) }));
    await expect(ana.mutation(api.loans.decide, { loanId, decision: "approved" })).rejects.toThrow(/already passed/);
  });

  test("one day of time-zone slack on the start date, no more", async () => {
    const { ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    await ben.mutation(api.loans.request, { toolId, startDate: day(-1), endDate: day(1) });
    const other = await ana.mutation(api.tools.create, { ...drill, name: "Ladder" });
    await expect(ben.mutation(api.loans.request, { toolId: other, startDate: day(-2), endDate: day(1) })).rejects.toThrow(/past/);
  });

  test("removing an address from ADMIN_EMAILS revokes admin rights on the very next call", async () => {
    const { ana, admin } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    expect((await admin.query(api.users.me, {}))?.role).toBe("admin");
    vi.stubEnv("ADMIN_EMAILS", "");
    expect((await admin.query(api.users.me, {}))?.role).toBe("user");
    await expect(admin.query(api.loans.all, {})).rejects.toThrow(/admin/);
    await expect(admin.mutation(api.tools.remove, { toolId })).rejects.toThrow(/own listings/);
  });

  test("an unverified email is never promoted", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("ADMIN_EMAILS", "admin@lendloop.test");
    const sneaky = t.withIdentity({ subject: "x", issuer: "https://clerk.test", name: "X", email: "admin@lendloop.test", emailVerified: false });
    await sneaky.mutation(api.users.store, {});
    expect((await sneaky.query(api.users.me, {}))?.role).toBe("user");
  });

  test("the Trusted Lender badge only appears on the lender's side of a loan", async () => {
    const { ana, ben, admin } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    const lenders = await admin.query(api.users.lenders, {});
    await admin.mutation(api.users.setTrustedLender, { userId: lenders[0]._id, trusted: true });
    const benId = (await ben.query(api.users.me, {}))!._id;
    await admin.mutation(api.users.setTrustedLender, { userId: benId, trusted: true });
    expect((await ben.query(api.loans.myRequests, {}))[0].counterpart?.trustedLender).toBe(true);
    expect((await ana.query(api.loans.incoming, {}))[0].counterpart?.trustedLender).toBe(false);
  });

  test("a booking can be cancelled by either side before it starts, and only returned after", async () => {
    const { t, ana, ben } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const first = await ben.mutation(api.loans.request, { toolId, startDate: day(5), endDate: day(6) });
    await ana.mutation(api.loans.decide, { loanId: first, decision: "approved" });
    await expect(ana.mutation(api.loans.markReturned, { loanId: first })).rejects.toThrow(/hasn't started/);
    await ben.mutation(api.loans.cancel, { loanId: first });
    const second = await ben.mutation(api.loans.request, { toolId, startDate: day(8), endDate: day(9) });
    await expect(ana.mutation(api.loans.cancel, { loanId: second })).rejects.toThrow(/Decline/);
    await ana.mutation(api.loans.decide, { loanId: second, decision: "approved" });
    await ana.mutation(api.loans.cancel, { loanId: second });
    const third = await ben.mutation(api.loans.request, { toolId, startDate: day(0), endDate: day(1) });
    await ana.mutation(api.loans.decide, { loanId: third, decision: "approved" });
    await expect(ben.mutation(api.loans.cancel, { loanId: third })).rejects.toThrow(/has started/);
    const statuses = await t.run(async (ctx) => Promise.all([first, second, third].map(async (id) => (await ctx.db.get(id))?.status)));
    expect(statuses).toEqual(["cancelled", "cancelled", "approved"]);
  });

  test("the owner cancelling a booking notifies the borrower", async () => {
    const { t, ana, ben } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "s");
    const sent: { event: string; recipient: { firstName: string } }[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response("ok");
    });
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(5), endDate: day(6) });
    await ana.mutation(api.loans.decide, { loanId, decision: "approved" });
    await ana.mutation(api.loans.cancel, { loanId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sent.map((e) => `${e.event}->${e.recipient.firstName}`)).toContain("owner_cancelled->Ben");
  });

  test("a retry for a loan that has moved on is skipped, not sent", async () => {
    const { t, ana, ben } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "s");
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("ok");
    });
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.run((ctx) => ctx.db.patch(loanId, { status: "cancelled" }));
    await t.action(internal.automation.notifyRequestEvent, { loanId, event: "requested", attempt: 2 });
    expect(calls).toBe(0);
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.find((e) => e.key === `notify:${loanId}:requested`)).toMatchObject({ status: "skipped", detail: "superseded" });
  });

  test("the handover email shows only after approval, and only to the two people on the loan", async () => {
    const { ana, ben, admin } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const loanId = await ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    expect((await ben.query(api.loans.myRequests, {}))[0].contactEmail).toBeNull();
    expect((await ana.query(api.loans.incoming, {}))[0].contactEmail).toBeNull();
    await ana.mutation(api.loans.decide, { loanId, decision: "approved" });
    expect((await ben.query(api.loans.myRequests, {}))[0].contactEmail).toBe("ana@example.com");
    expect((await ana.query(api.loans.incoming, {}))[0].contactEmail).toBe("ben@example.com");
    expect((await admin.query(api.loans.all, {}))[0].contactEmail).toBeNull();
  });

  test("a booking starts on its start day, not the evening before", () => {
    const lateTonight = Date.parse(`${today()}T23:30:00Z`);
    expect(hasStarted(today(lateTonight), lateTonight)).toBe(true);
    expect(hasStarted(today(lateTonight + 86_400_000), lateTonight)).toBe(false);
  });

  test("validation errors reach the user as readable messages", async () => {
    const { ana } = await world();
    await expect(ana.mutation(api.tools.create, { ...drill, name: "x" })).rejects.toThrow(/name must be 2 to 60 characters/);
  });

  test("a loan already reminded today is not returned again", async () => {
    const { t, ana } = await world();
    const toolId = await ana.mutation(api.tools.create, drill);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    const [owner, borrower] = [users.find((u) => u.name === "Ana Reyes")!, users.find((u) => u.name === "Ben Cruz")!];
    const loanId = await t.run((ctx) =>
      ctx.db.insert("loans", { toolId, ownerId: owner._id, borrowerId: borrower._id, startDate: day(-5), endDate: day(-1), status: "approved", createdAt: Date.now() }),
    );
    expect(await t.query(internal.automation.overdueLoans, { asOf: day(0) })).toHaveLength(1);
    await t.mutation(internal.automation.recordReminder, { loanId, reminderDate: day(0), status: "sent" });
    expect(await t.query(internal.automation.overdueLoans, { asOf: day(0) })).toHaveLength(0);
    expect(await t.query(internal.automation.overdueLoans, { asOf: day(1) })).toHaveLength(1);
  });

  test("a webhook that never answers times out, and the last attempt ends as failed", async () => {
    const { t, ana } = await world();
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook");
    vi.stubEnv("N8N_WEBHOOK_SIGNING_SECRET", "s");
    vi.stubGlobal("fetch", (_u: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const toolId = await ana.mutation(api.tools.create, drill);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    const [owner, borrower] = [users.find((u) => u.name === "Ana Reyes")!, users.find((u) => u.name === "Ben Cruz")!];
    const loanId = await t.run((ctx) =>
      ctx.db.insert("loans", { toolId, ownerId: owner._id, borrowerId: borrower._id, startDate: day(1), endDate: day(2), status: "requested", createdAt: Date.now() }),
    );
    let done = false;
    const call = t.action(internal.automation.notifyRequestEvent, { loanId, event: "requested", attempt: 5 }).then(() => {
      done = true;
    });
    for (let i = 0; i < 40 && !done; i++) await vi.advanceTimersByTimeAsync(500);
    await call;
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: 5, detail: "no answer within 10s" });
  });
});
