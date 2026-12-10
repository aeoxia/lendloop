import { ConvexError, v } from "convex/values";

export const CATEGORIES = [
  "power_tools",
  "hand_tools",
  "garden",
  "kitchen",
  "camping",
  "cleaning",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const category = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const condition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);
export type LoanStatus = "requested" | "approved" | "declined" | "cancelled" | "returned";

// What a notification is about. "cancelled" is the borrower withdrawing; "owner_cancelled" is
// the owner calling off a booking; "listing_removed" is the listing going away.
export const notificationEvent = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("owner_cancelled"),
  v.literal("returned"),
  v.literal("listing_removed"),
);
export type NotificationEvent = LoanStatus | "owner_cancelled" | "listing_removed";

// The loan status each notice describes. A retry whose loan has since moved on is skipped
// rather than sending a stale message.
export const EVENT_STATUS: Record<NotificationEvent, LoanStatus> = {
  requested: "requested",
  approved: "approved",
  declined: "declined",
  cancelled: "cancelled",
  owner_cancelled: "cancelled",
  returned: "returned",
  listing_removed: "cancelled",
};

export const role = v.union(v.literal("admin"), v.literal("user"));

export const LIMITS = { name: [2, 60], description: [0, 280] } as const;

export function cleanText(value: string, field: keyof typeof LIMITS): string {
  const text = value.trim().replace(/\s+/g, " ");
  const [min, max] = LIMITS[field];
  if (text.length < min || text.length > max) {
    throw new ConvexError(`The ${field} must be ${min} to ${max} characters.`);
  }
  return text;
}
