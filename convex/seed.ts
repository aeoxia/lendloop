import { internalMutation } from "./_generated/server";
import { today } from "./lib/dates";

// Demo data for reviewers: `npx convex run seed:demo`. Fictional people, example.com addresses.
// Run it once on an empty deployment; it refuses to run twice.
export const demo = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await ctx.db.query("tools").first()) return "already seeded";
    const person = (name: string, email: string, trustedLender = false) =>
      ctx.db.insert("users", { tokenIdentifier: `seed|${email}`, name, email, role: "user", trustedLender });
    const maya = await person("Maya Santos", "maya@example.com", true);
    const leo = await person("Leo Ramos", "leo@example.com");
    const ivy = await person("Ivy Tan", "ivy@example.com");
    const now = Date.now();
    const tool = (ownerId: typeof maya, name: string, category: "power_tools" | "garden" | "camping" | "kitchen" | "hand_tools", condition: "new" | "good" | "fair", description: string) =>
      ctx.db.insert("tools", { ownerId, name, category, condition, description, createdAt: now });
    const drill = await tool(maya, "Cordless drill", "power_tools", "good", "18V with two batteries and a bit set.");
    await tool(maya, "Pressure washer", "power_tools", "fair", "Great for patios. Bring your own extension cord.");
    await tool(leo, "Hedge trimmer", "garden", "good", "Electric, 50 cm blade.");
    const tent = await tool(leo, "Four-person tent", "camping", "new", "Used twice. Pegs and footprint included.");
    await tool(ivy, "Stand mixer", "kitchen", "good", "Dough hook, whisk and paddle.");
    await tool(ivy, "Socket wrench set", "hand_tools", "good", "Metric and imperial.");
    const day = (offset: number) => today(now + offset * 86_400_000);
    await ctx.db.insert("loans", { toolId: tent, ownerId: leo, borrowerId: ivy, startDate: day(-6), endDate: day(-2), status: "approved", createdAt: now, decidedAt: now });
    await ctx.db.insert("loans", { toolId: drill, ownerId: maya, borrowerId: leo, startDate: day(2), endDate: day(4), status: "requested", createdAt: now });
    return "seeded 3 people, 6 tools, 1 overdue loan, 1 pending request";
  },
});
