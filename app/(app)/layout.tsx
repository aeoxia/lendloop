import { auth } from "@clerk/nextjs/server";
import { type ReactNode, Suspense } from "react";
import { SignedInGate } from "@/components/SignedInGate";

// Every page here is gated on the Clerk session, which is read per request, so there is no
// instant (prerendered) shell to validate; see Next's "Authentication with Cache Components".
export const instant = false;

// Signed-in pages. The check lives with the pages it protects (Clerk's resource-based
// pattern); every Convex function checks the caller again, so this is never the only gate.
async function SignedIn({ children }: { children: ReactNode }) {
  const { isAuthenticated, redirectToSignIn } = await auth();
  if (!isAuthenticated) return redirectToSignIn();
  return children;
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p className="mx-auto max-w-5xl px-4 py-8 text-sm text-stone-500">Loading...</p>}>
      <SignedIn>
        <SignedInGate>{children}</SignedInGate>
      </SignedIn>
    </Suspense>
  );
}
