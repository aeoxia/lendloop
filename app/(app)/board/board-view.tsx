"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Button, Empty, ErrorNote, Page, Pill, field } from "@/components/ui";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, type CategoryKey, errorMessage, localToday, shortDate } from "@/lib/ui";

function RequestForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const [start, setStart] = useState(localToday());
  const [end, setEnd] = useState(localToday());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-3 grid gap-2 rounded-lg bg-stone-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await request({ toolId, startDate: start, endDate: end });
          onDone();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-stone-600">
          From
          <input type="date" className={field} value={start} min={localToday()} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className="text-xs text-stone-600">
          Until
          <input type="date" className={field} value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
        </label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>Send request</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      <ErrorNote message={error} />
    </form>
  );
}

export default function Board() {
  const [category, setCategory] = useState<CategoryKey | undefined>();
  const tools = useQuery(api.tools.board, { category });
  const [open, setOpen] = useState<Id<"tools"> | null>(null);
  const [sent, setSent] = useState<Id<"tools"> | null>(null);

  return (
    <Page title="Browse tools" intro="Everything your neighbours lend. Ask for dates; the owner approves.">
      <div className="flex flex-wrap gap-2">
        {[undefined, ...CATEGORIES].map((c) => (
          <button
            key={c ?? "all"}
            onClick={() => setCategory(c)}
            className={`rounded-full border px-3 py-1 text-sm ${category === c ? "border-stone-900 bg-stone-900 text-white" : "border-stone-300 text-stone-700 hover:bg-stone-100"}`}
          >
            {c ? CATEGORY_LABELS[c] : "All"}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {tools === undefined ? (
          <p className="text-sm text-stone-500">Loading...</p>
        ) : tools.length === 0 ? (
          <Empty>No tools in this category yet.</Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {tools.map((t) => (
              <li key={t._id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">{t.name}</h3>
                    <p className="text-xs text-stone-500">
                      {CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]}
                    </p>
                  </div>
                  {t.availability === "available" ? (
                    <Pill tone="green">Available</Pill>
                  ) : (
                    <Pill tone="amber">{t.backOn ? `Back ${shortDate(t.backOn)}` : "On loan"}</Pill>
                  )}
                </div>
                {t.description && <p className="mt-2 text-sm text-stone-700">{t.description}</p>}
                <div className="mt-3 flex items-center justify-between text-sm">
                  <span className="text-stone-600">
                    {t.isMine ? "Your listing" : `Lent by ${t.owner?.firstName ?? "a neighbour"}`}{" "}
                    {t.owner?.trustedLender && <Pill tone="blue">Trusted Lender</Pill>}
                  </span>
                  {!t.isMine && open !== t._id && (
                    sent === t._id ? <Pill tone="green">Request sent</Pill> : <Button onClick={() => setOpen(t._id)}>Request to borrow</Button>
                  )}
                </div>
                {open === t._id && (
                  <RequestForm
                    toolId={t._id}
                    onDone={() => {
                      setOpen(null);
                      setSent(t._id);
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
