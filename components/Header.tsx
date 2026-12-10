"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/convex/_generated/api";

const LINKS = [
  { href: "/board", label: "Browse" },
  { href: "/lend", label: "My listings" },
  { href: "/requests", label: "Requests" },
];

function Nav() {
  const me = useQuery(api.users.me);
  const path = usePathname();
  const links = me?.role === "admin" ? [...LINKS, { href: "/admin", label: "Admin" }] : LINKS;
  return (
    <nav className="flex items-center gap-1 text-sm">
      {links.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className={`whitespace-nowrap rounded-full px-3 py-1.5 ${path.startsWith(l.href) ? "bg-stone-900 text-white" : "text-stone-600 hover:bg-stone-100"}`}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

export function Header() {
  return (
    <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-600 text-sm text-white">L</span>
          LendLoop
        </Link>
        <Authenticated>
          <div className="order-last -mx-1 w-full overflow-x-auto sm:order-none sm:mx-0 sm:ml-auto sm:w-auto">
            <Nav />
          </div>
          <UserButton />
        </Authenticated>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className="rounded-full bg-stone-900 px-4 py-1.5 text-sm text-white hover:bg-stone-700">Sign in</button>
          </SignInButton>
        </Unauthenticated>
      </div>
    </header>
  );
}
