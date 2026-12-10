"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { Button, Empty, ErrorNote, Page, Pill, field } from "@/components/ui";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, type CategoryKey, type ConditionKey, errorMessage } from "@/lib/ui";

type Draft = { name: string; category: CategoryKey; condition: ConditionKey; description: string };
const EMPTY: Draft = { name: "", category: "power_tools", condition: "good", description: "" };

function ToolForm({ initial, submitLabel, onSubmit, onCancel }: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (d: Draft) => Promise<void>;
  onCancel?: () => void;
}) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(d);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="text-sm text-stone-700">
        Name
        <input className={field} value={d.name} maxLength={60} required onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Cordless drill" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm text-stone-700">
          Category
          <select className={field} value={d.category} onChange={(e) => setD({ ...d, category: e.target.value as CategoryKey })}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>
        <label className="text-sm text-stone-700">
          Condition
          <select className={field} value={d.condition} onChange={(e) => setD({ ...d, condition: e.target.value as ConditionKey })}>
            {(Object.keys(CONDITION_LABELS) as ConditionKey[]).map((c) => <option key={c} value={c}>{CONDITION_LABELS[c]}</option>)}
          </select>
        </label>
      </div>
      <label className="text-sm text-stone-700">
        Short description
        <textarea className={field} rows={2} maxLength={280} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="18V, two batteries, bits included" />
      </label>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{submitLabel}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
      <ErrorNote message={error} />
    </form>
  );
}

function Listing({ tool }: { tool: Doc<"tools"> & { pendingRequests: number; onLoan: boolean } }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (editing) {
    return (
      <li className="rounded-xl border border-stone-200 bg-white p-4">
        <ToolForm
          initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
          submitLabel="Save"
          onSubmit={async (d) => {
            await update({ toolId: tool._id, ...d });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{tool.name}</h3>
          <p className="text-xs text-stone-500">{CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}</p>
        </div>
        <div className="flex gap-1">
          {tool.onLoan && <Pill tone="amber">On loan</Pill>}
          {tool.pendingRequests > 0 && <Pill tone="blue">{tool.pendingRequests} pending</Pill>}
        </div>
      </div>
      {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
      <div className="mt-3 flex gap-2">
        <Button variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
        <Button
          variant="danger"
          onClick={async () => {
            if (!confirm(`Delete "${tool.name}"? Pending requests and upcoming bookings will be cancelled, and each borrower told.`)) return;
            setError(null);
            try {
              await remove({ toolId: tool._id });
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          Delete
        </Button>
      </div>
      <ErrorNote message={error} />
    </li>
  );
}

export default function Lend() {
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const [formKey, setFormKey] = useState(0);
  return (
    <Page title="My listings" intro="What you're happy to lend. You decide who borrows it and when.">
      <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr]">
        <section className="h-fit rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="mb-3 font-semibold">List a tool</h2>
          <ToolForm
            key={formKey}
            initial={EMPTY}
            submitLabel="List it"
            onSubmit={async (d) => {
              await create(d);
              setFormKey((k) => k + 1);
            }}
          />
        </section>
        <section>
          {tools === undefined ? (
            <p className="text-sm text-stone-500">Loading...</p>
          ) : tools.length === 0 ? (
            <Empty>You haven&apos;t listed anything yet.</Empty>
          ) : (
            <ul className="grid gap-3">{tools.map((t) => <Listing key={t._id} tool={t} />)}</ul>
          )}
        </section>
      </div>
    </Page>
  );
}
