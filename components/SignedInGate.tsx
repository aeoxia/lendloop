"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { AuthLoading, Authenticated, Unauthenticated, useMutation, useQuery } from "convex/react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/ui";

function Note({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-stone-600">{children}</div>;
}

// Creates or refreshes the user row once Convex has accepted the Clerk session, and waits for it,
// so pages never query before the server knows who is asking (first sign-in included).
function Ready({ children }: { children: ReactNode }) {
  const me = useQuery(api.users.me);
  const store = useMutation(api.users.store);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    store({}).then(
      () => setError(null),
      (err) => setError(errorMessage(err)),
    );
  }, [store, attempt]);
  if (error && !me) {
    return (
      <Note>
        We couldn&apos;t set up your account: {error}{" "}
        <button className="underline underline-offset-2" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </Note>
    );
  }
  if (!me) return <Note>Setting up your account...</Note>;
  return children;
}

function SignedOut() {
  const { isSignedIn } = useAuth();
  if (isSignedIn) {
    return (
      <Note>
        You&apos;re signed in, but the LendLoop backend did not accept the session. Check that the Convex integration is
        active in the Clerk dashboard and that CLERK_JWT_ISSUER_DOMAIN is set on the Convex deployment (see the README).
      </Note>
    );
  }
  return (
    <Note>
      <SignInButton mode="modal">
        <button className="rounded-full bg-emerald-600 px-5 py-2.5 font-medium text-white">Sign in to lend or borrow</button>
      </SignInButton>
    </Note>
  );
}

export function SignedInGate({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthLoading>
        <Note>Loading...</Note>
      </AuthLoading>
      <Unauthenticated>
        <SignedOut />
      </Unauthenticated>
      <Authenticated>
        <Ready>{children}</Ready>
      </Authenticated>
    </>
  );
}
