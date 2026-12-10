"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { LoanRow } from "@/components/LoanRow";
import { Button, Empty, ErrorNote, Page, Pill } from "@/components/ui";
import { CATEGORY_LABELS, errorMessage } from "@/lib/ui";

export default function Admin() {
  const me = useQuery(api.users.me);
  const loans = useQuery(api.loans.all, me?.role === "admin" ? {} : "skip");
  const tools = useQuery(api.tools.board, me?.role === "admin" ? {} : "skip");
  const lenders = useQuery(api.users.lenders, me?.role === "admin" ? {} : "skip");
  const remove = useMutation(api.tools.remove);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<unknown>) => async () => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (me === undefined) return <Page title="Admin"><p className="text-sm text-stone-500">Loading...</p></Page>;
  if (me?.role !== "admin") return <Page title="Admin"><Empty>This page is for admins.</Empty></Page>;

  return (
    <Page title="Admin" intro="Moderate listings, see every loan, and mark lenders you trust.">
      <ErrorNote message={error} />
      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 font-semibold">Lenders</h2>
          {!lenders?.length ? <Empty>No lenders yet.</Empty> : (
            <ul className="grid gap-2">
              {lenders.map((u) => (
                <li key={u._id} className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                  <span>
                    {u.name} <span className="text-stone-500">· {u.listings} listing{u.listings === 1 ? "" : "s"}</span>{" "}
                    {u.trustedLender && <Pill tone="blue">Trusted Lender</Pill>}
                  </span>
                  <Button variant="ghost" onClick={act(() => setTrusted({ userId: u._id, trusted: !u.trustedLender }))}>
                    {u.trustedLender ? "Remove trust" : "Mark trusted"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <h2 className="mb-3 mt-8 font-semibold">All listings</h2>
          {!tools?.length ? <Empty>No listings.</Empty> : (
            <ul className="grid gap-2">
              {tools.map((t) => (
                <li key={t._id} className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                  <span>
                    {t.name} <span className="text-stone-500">· {CATEGORY_LABELS[t.category]} · {t.owner?.firstName}</span>
                  </span>
                  <Button
                    variant="danger"
                    onClick={act(async () => {
                      if (confirm(`Remove "${t.name}" from LendLoop?`)) await remove({ toolId: t._id });
                    })}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h2 className="mb-3 font-semibold">All loans</h2>
          {!loans?.length ? <Empty>No loans yet.</Empty> : (
            <ul className="grid gap-3">
              {loans.map((l) => (
                <LoanRow key={l._id} loan={{ ...l, counterpart: l.borrower, contactEmail: null }} who={`${l.owner?.firstName ?? "Someone"} lends to`} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </Page>
  );
}
