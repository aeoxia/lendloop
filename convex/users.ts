import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { adminEmails, firstName, isAdmin as callerIsAdmin, requireAdmin, viewer } from "./lib/auth";

// Called by the client once Convex has accepted the Clerk token. Creates or refreshes the
// user row. Roles live here, not in the client: ADMIN_EMAILS (a Convex environment variable)
// names the admins by verified email, re-checked on every sign-in, so removing an address demotes it.
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Sign in first.");
    const email = identity.email?.toLowerCase();
    const name = (identity.name || identity.givenName || identity.nickname || "Neighbour").slice(0, 80);
    const isAdmin = !!email && identity.emailVerified === true && adminEmails().includes(email);
    const existing = await viewer(ctx);
    if (existing) {
      await ctx.db.patch(existing._id, {
        name,
        email,
        role: isAdmin ? "admin" : "user",
      });
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: isAdmin ? "admin" : "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await viewer(ctx);
    if (!user) return null;
    const role = (await callerIsAdmin(ctx)) ? "admin" : "user";
    return { _id: user._id, name: user.name, role, trustedLender: user.trustedLender };
  },
});

// Admin: everyone who has listed a tool, with the trust flag.
export const lenders = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    const tools = await ctx.db.query("tools").collect();
    return users
      .map((u) => ({
        _id: u._id,
        name: u.name,
        firstName: firstName(u),
        role: u.role,
        trustedLender: u.trustedLender,
        listings: tools.filter((t) => t.ownerId === u._id && !t.removedAt).length,
      }))
      .filter((u) => u.listings > 0 || u.trustedLender);
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("No such user.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});
