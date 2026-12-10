import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type Ctx = QueryCtx | MutationCtx;

// Every rule is enforced here, on the server, from the verified Clerk token. The UI only hides
// buttons; it is never the thing that says no.
export async function viewer(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireViewer(ctx: Ctx): Promise<Doc<"users">> {
  const user = await viewer(ctx);
  if (!user) throw new ConvexError("Sign in to do that.");
  return user;
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

// Admin rights are decided live on every call: the caller's verified email must be in
// ADMIN_EMAILS right now. The stored role only mirrors this for display, so removing an address
// takes effect on the next request, whether or not that person reloads the app.
export async function isAdmin(ctx: Ctx): Promise<boolean> {
  const identity = await ctx.auth.getUserIdentity();
  const email = identity?.email?.toLowerCase();
  return !!email && identity?.emailVerified === true && adminEmails().includes(email);
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireViewer(ctx);
  if (!(await isAdmin(ctx))) throw new ConvexError("Only an admin can do that.");
  return user;
}

export function firstName(user: Pick<Doc<"users">, "name">): string {
  return user.name.split(" ")[0] || "A neighbour";
}
