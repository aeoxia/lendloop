"use client";

import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/ui";

export default function Home() {
  const tools = useQuery(api.tools.publicAvailable);
  return (
    <main className="mx-auto max-w-5xl px-4 py-12">
      <section className="max-w-2xl">
        <p className="text-sm font-medium text-emerald-700">LendLoop</p>
        <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Borrow what you need. Lend what you don&apos;t.</h1>
        <p className="mt-4 text-lg text-stone-600">
          A lending board for your street. List the drill that sits in a drawer, borrow the ladder you need once a year, and
          let LendLoop send the reminders.
        </p>
        <div className="mt-6">
          <Unauthenticated>
            <SignInButton mode="modal">
              <button className="rounded-full bg-emerald-600 px-5 py-2.5 font-medium text-white hover:bg-emerald-700">
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </Unauthenticated>
          <Authenticated>
            <Link href="/board" className="rounded-full bg-emerald-600 px-5 py-2.5 font-medium text-white hover:bg-emerald-700">
              Go to the board
            </Link>
          </Authenticated>
        </div>
      </section>

      <section className="mt-14">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Available now</h2>
        {tools === undefined ? (
          <p className="mt-4 text-sm text-stone-500">Loading tools...</p>
        ) : tools.length === 0 ? (
          <p className="mt-4 text-sm text-stone-500">Nothing listed yet. Be the first to lend something.</p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t, i) => (
              <li key={i} className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3">
                <span className="font-medium">{t.name}</span>
                <span className="text-xs text-stone-500">{CATEGORY_LABELS[t.category]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
