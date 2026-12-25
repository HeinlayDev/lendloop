"use client";

import { ReactNode, useEffect, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";

/**
 * Makes sure the signed-in person has a row in the Convex users table before
 * the signed-in pages render. useConvexAuth (not Clerk's useAuth) is used so
 * we wait until Convex itself has accepted the token.
 */
export default function EnsureUser({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const storeUser = useMutation(api.users.store);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    storeUser().then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, storeUser]);

  if (isLoading || (isAuthenticated && !ready)) {
    return <p className="text-sm text-stone-500">Loading…</p>;
  }
  if (!isAuthenticated) {
    return <p className="text-sm text-stone-500">Please sign in to continue.</p>;
  }
  return <>{children}</>;
}
