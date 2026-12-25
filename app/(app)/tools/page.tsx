"use client";

import { FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, errorMessage, type Category } from "@/lib/labels";

function today() {
  return new Date().toISOString().slice(0, 10);
}

function RequestForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const requestLoan = useMutation(api.loans.request);
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestLoan({ toolId, startDate, endDate });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-3 flex flex-wrap items-end gap-2">
      <div>
        <label className="label" htmlFor={`start-${toolId}`}>From</label>
        <input id={`start-${toolId}`} type="date" className="input" min={today()} value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
      </div>
      <div>
        <label className="label" htmlFor={`end-${toolId}`}>Until</label>
        <input id={`end-${toolId}`} type="date" className="input" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
      </div>
      <button type="submit" className="btn-primary" disabled={busy}>Send request</button>
      {error && <p className="w-full text-sm text-red-700">{error}</p>}
    </form>
  );
}

export default function BrowseToolsPage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.listAll, category ? { category } : {});
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [sentFor, setSentFor] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Browse tools</h1>
        <select className="input w-auto" value={category} onChange={(e) => setCategory(e.target.value as Category | "")} aria-label="Filter by category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
          ))}
        </select>
      </div>

      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-sm text-stone-500">No tools in this category yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{tool.name}</p>
                  <p className="text-xs text-stone-500">
                    {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} · by {tool.isMine ? "you" : tool.ownerName}
                    {tool.ownerTrusted && <span className="badge ml-1 bg-emerald-100 text-emerald-800">Trusted Lender</span>}
                  </p>
                </div>
                <span className={`badge ${tool.available ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                  {tool.available ? "Available" : "On loan"}
                </span>
              </div>
              <p className="mt-2 text-sm text-stone-700">{tool.description}</p>

              {!tool.isMine && (
                <>
                  {sentFor === tool._id ? (
                    <p className="mt-3 text-sm text-emerald-700">Request sent. You can follow it under My requests.</p>
                  ) : openFor === tool._id ? (
                    <RequestForm
                      toolId={tool._id}
                      onDone={() => {
                        setOpenFor(null);
                        setSentFor(tool._id);
                      }}
                    />
                  ) : (
                    <button className="btn-secondary mt-3" onClick={() => setOpenFor(tool._id)}>Request to borrow</button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
