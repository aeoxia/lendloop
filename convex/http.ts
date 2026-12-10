import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import { assertDay } from "./lib/dates";
import { verifySignature } from "./lib/signing";

const http = httpRouter();

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Reads the raw body once and checks the HMAC before anything is parsed or touched.
async function signed(request: Request): Promise<{ body: string } | Response> {
  const body = await request.text();
  const check = await verifySignature(
    process.env.AUTOMATION_API_SECRET,
    request.headers.get("X-LendLoop-Timestamp"),
    request.headers.get("X-LendLoop-Signature"),
    body,
  );
  if (!check.ok) {
    console.warn(`automation request rejected: ${check.reason}`);
    return json(401, { error: "invalid signature" });
  }
  return { body };
}

http.route({
  path: "/automation/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await signed(request);
    if (auth instanceof Response) return auth;
    let asOf: string;
    try {
      asOf = assertDay(JSON.parse(auth.body).asOf, "asOf");
    } catch {
      return json(400, { error: "body must be {\"asOf\": \"YYYY-MM-DD\"}" });
    }
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { asOf });
    return json(200, { asOf, count: loans.length, loans });
  }),
});

http.route({
  path: "/automation/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const auth = await signed(request);
    if (auth instanceof Response) return auth;
    let input: { loanId: string; reminderDate: string; status: "sent" | "failed"; detail?: string };
    try {
      input = JSON.parse(auth.body);
      assertDay(input.reminderDate, "reminderDate");
      if (input.status !== "sent" && input.status !== "failed") throw new Error("status");
      if (typeof input.loanId !== "string") throw new Error("loanId");
    } catch {
      return json(400, { error: "body must be {loanId, reminderDate, status: sent|failed, detail?}" });
    }
    try {
      const result = await ctx.runMutation(internal.automation.recordReminder, {
        loanId: input.loanId as Id<"loans">,
        reminderDate: input.reminderDate,
        status: input.status,
        detail: typeof input.detail === "string" ? input.detail : undefined,
      });
      return json(200, { ok: true, ...result });
    } catch {
      return json(404, { error: "unknown loan" });
    }
  }),
});

export default http;
