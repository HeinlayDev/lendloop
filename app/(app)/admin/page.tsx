"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import LoanList from "@/components/LoanList";
import { CATEGORY_LABELS, errorMessage } from "@/lib/labels";

function AdminDashboard() {
  const loans = useQuery(api.loans.all);
  const users = useQuery(api.admin.listUsers);
  const tools = useQuery(api.tools.listAll, {});
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Admin</h1>
      {error && <p className="text-sm text-red-700">{error}</p>}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">People</h2>
        <ul className="card divide-y divide-stone-100 p-0">
          {users?.map((user) => (
            <li key={user._id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>
                {user.name} {user.role === "admin" && <span className="badge bg-stone-100 text-stone-700">admin</span>}
              </span>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={user.trustedLender}
                  onChange={(e) => run(() => setTrusted({ userId: user._id as Id<"users">, trusted: e.target.checked }))}
                />
                Trusted Lender
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">All listings</h2>
        <ul className="card divide-y divide-stone-100 p-0">
          {tools?.map((tool) => (
            <li key={tool._id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>
                {tool.name} · {CATEGORY_LABELS[tool.category]} · {tool.ownerName}
              </span>
              <button
                className="btn-danger"
                onClick={() => {
                  if (confirm(`Remove "${tool.name}"?`)) run(() => removeTool({ toolId: tool._id }));
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">All loans</h2>
        <LoanList loans={loans} as="admin" />
      </section>
    </div>
  );
}

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  // The page hides itself for non-admins, but the real check is requireAdmin() in Convex.
  if (me?.role !== "admin") return <p className="text-sm text-stone-600">This page is for admins.</p>;
  return <AdminDashboard />;
}
