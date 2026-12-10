"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { LoanRow } from "@/components/LoanRow";
import { Button, Empty, ErrorNote, Page } from "@/components/ui";
import { errorMessage } from "@/lib/ui";

function useAct() {
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>) => async () => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return { error, run };
}

export default function Requests() {
  const [tab, setTab] = useState<"mine" | "incoming">("incoming");
  const mine = useQuery(api.loans.myRequests);
  const incoming = useQuery(api.loans.incoming);
  const decide = useMutation(api.loans.decide);
  const cancel = useMutation(api.loans.cancel);
  const returned = useMutation(api.loans.markReturned);
  const { error, run } = useAct();
  const confirmThen = (question: string, fn: () => Promise<unknown>) => run(async () => {
    if (confirm(question)) await fn();
  });
  const list = tab === "mine" ? mine : incoming;
  const waiting = incoming?.filter((l) => l.status === "requested").length ?? 0;

  return (
    <Page title="Requests" intro="Approve what you lend, track what you borrow.">
      <div className="flex gap-2">
        <Button variant={tab === "incoming" ? "primary" : "ghost"} onClick={() => setTab("incoming")}>
          Incoming requests{waiting ? ` (${waiting})` : ""}
        </Button>
        <Button variant={tab === "mine" ? "primary" : "ghost"} onClick={() => setTab("mine")}>My requests</Button>
      </div>
      <ErrorNote message={error} />
      <div className="mt-6">
        {list === undefined ? (
          <p className="text-sm text-stone-500">Loading...</p>
        ) : list.length === 0 ? (
          <Empty>{tab === "mine" ? "You haven't asked to borrow anything yet." : "Nobody has asked for your tools yet."}</Empty>
        ) : (
          <ul className="grid gap-3">
            {list.map((loan) => {
              const id = loan._id as Id<"loans">;
              const actions =
                tab === "incoming" ? (
                  loan.status === "requested" ? (
                    <>
                      <Button onClick={run(() => decide({ loanId: id, decision: "approved" }))}>Approve</Button>
                      <Button variant="ghost" onClick={run(() => decide({ loanId: id, decision: "declined" }))}>Decline</Button>
                    </>
                  ) : loan.status === "approved" && loan.started ? (
                    <Button variant="ghost" onClick={run(() => returned({ loanId: id }))}>Mark returned</Button>
                  ) : loan.status === "approved" ? (
                    <Button variant="danger" onClick={confirmThen(`Cancel ${loan.counterpart?.firstName ?? "their"}'s booking of the ${loan.toolName}? They'll be told straight away.`, () => cancel({ loanId: id }))}>Cancel booking</Button>
                  ) : null
                ) : loan.status === "requested" ? (
                  <Button variant="ghost" onClick={run(() => cancel({ loanId: id }))}>Cancel request</Button>
                ) : loan.status === "approved" && !loan.started ? (
                  <Button variant="danger" onClick={confirmThen(`Cancel your booking of the ${loan.toolName}? ${loan.counterpart?.firstName ?? "The owner"} will be told straight away.`, () => cancel({ loanId: id }))}>Cancel booking</Button>
                ) : null;
              return <LoanRow key={loan._id} loan={loan} who={tab === "mine" ? "From" : "Requested by"} actions={actions} />;
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}
