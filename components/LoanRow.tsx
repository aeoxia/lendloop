"use client";

import type { ReactNode } from "react";
import { Pill } from "@/components/ui";
import { STATUS_LABELS, shortDate, timeAgo } from "@/lib/ui";

export type LoanView = {
  _id: string;
  toolName: string;
  toolRemoved: boolean;
  started: boolean;
  contactEmail: string | null;
  counterpart: { firstName: string; trustedLender: boolean } | null;
  startDate: string;
  endDate: string;
  status: keyof typeof STATUS_LABELS;
  overdueDays: number;
  activity: {
    kind: "request_notification" | "overdue_reminder";
    event: string | null;
    status: "pending" | "sent" | "failed" | "skipped";
    detail: string | null;
    at: number;
    attempts: number;
  }[];
};

const TONES = { requested: "blue", approved: "green", declined: "stone", cancelled: "stone", returned: "stone" } as const;

const NOTICES: Record<string, string> = {
  requested: "Request notice to owner",
  approved: "Approval notice to borrower",
  declined: "Decline notice to borrower",
  cancelled: "Cancellation notice to owner",
  owner_cancelled: "Booking-cancelled notice to borrower",
  returned: "Return confirmation to borrower",
  listing_removed: "Listing-removed notice to borrower",
};

function activityLine(a: LoanView["activity"][number]): string {
  const what = a.kind === "overdue_reminder" ? "Overdue reminder" : (a.event && NOTICES[a.event]) || "Notification";
  if (a.status === "sent") return `${what} sent ${timeAgo(a.at)}`;
  if (a.status === "failed") return `${what} failed after ${a.attempts} tries (${timeAgo(a.at)})`;
  if (a.status === "pending") return `${what} retrying (try ${a.attempts})`;
  if (a.detail === "superseded") return `${what} not sent: the loan changed first`;
  return `${what} skipped: automation not configured`;
}

export function LoanRow({ loan, who, actions }: { loan: LoanView; who: string; actions?: ReactNode }) {
  return (
    <li className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{loan.toolName}</h3>
          <p className="text-sm text-stone-600">
            {who} {loan.counterpart?.firstName ?? "a neighbour"}
            {loan.counterpart?.trustedLender && <> <Pill tone="blue">Trusted Lender</Pill></>} ·{" "}
            {loan.startDate === loan.endDate ? shortDate(loan.startDate) : `${shortDate(loan.startDate)} to ${shortDate(loan.endDate)}`}
          </p>
        </div>
        <div className="flex gap-1">
          {loan.overdueDays > 0 && <Pill tone="red">{loan.overdueDays} day{loan.overdueDays > 1 ? "s" : ""} overdue</Pill>}
          {loan.toolRemoved && <Pill tone="stone">Listing removed</Pill>}
          {loan.status === "approved" && !loan.started ? (
            <Pill tone="blue">Booked</Pill>
          ) : (
            <Pill tone={TONES[loan.status]}>{STATUS_LABELS[loan.status]}</Pill>
          )}
        </div>
      </div>
      {loan.contactEmail && (
        <p className="mt-1 text-sm text-stone-600">
          Arrange the handover:{" "}
          <a className="underline underline-offset-2" href={`mailto:${loan.contactEmail}`}>
            {loan.contactEmail}
          </a>
        </p>
      )}
      {loan.activity.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-stone-500">
          {loan.activity.map((a, i) => <li key={i}>{activityLine(a)}</li>)}
        </ul>
      )}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}
