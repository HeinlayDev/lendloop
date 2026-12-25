"use client";

import { useQuery } from "convex/react";
import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/labels";

// Public page: no sign-in needed. listPublic only returns name and category.
export default function HomePage() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <div className="space-y-8">
      <section className="space-y-3 py-6 text-center">
        <h1 className="text-4xl font-bold text-emerald-900">LendLoop</h1>
        <p className="text-lg text-stone-600">Borrow what you need. Lend what you don&apos;t.</p>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className="btn-primary">Sign in to lend or borrow</button>
          </SignInButton>
        </Unauthenticated>
        <Authenticated>
          <Link href="/tools" className="btn-primary">
            Go to your tools
          </Link>
        </Authenticated>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Available now</h2>
        {tools === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="text-sm text-stone-500">No tools listed yet. Be the first to lend one.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <li key={tool._id} className="card flex items-center justify-between">
                <span className="font-medium">{tool.name}</span>
                <span className="badge bg-stone-100 text-stone-700">{CATEGORY_LABELS[tool.category]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
