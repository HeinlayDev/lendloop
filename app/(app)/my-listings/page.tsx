"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import ToolForm from "@/components/ToolForm";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage } from "@/lib/labels";

export default function MyListingsPage() {
  const tools = useQuery(api.tools.listMine);
  const createTool = useMutation(api.tools.create);
  const updateTool = useMutation(api.tools.update);
  const removeTool = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(toolId: Id<"tools">) {
    if (!confirm("Delete this listing? Open requests on it will be cancelled.")) return;
    setError(null);
    try {
      await removeTool({ toolId });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">My listings</h1>

      <section className="card">
        <h2 className="mb-3 font-medium">List a tool</h2>
        <ToolForm submitLabel="List tool" onSubmit={async (input) => void (await createTool(input))} />
      </section>

      {error && <p className="text-sm text-red-700">{error}</p>}

      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-sm text-stone-500">You haven&apos;t listed anything yet.</p>
      ) : (
        <ul className="space-y-3">
          {tools.map((tool) => (
            <li key={tool._id} className="card">
              {editing === tool._id ? (
                <ToolForm
                  initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
                  submitLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (input) => {
                    await updateTool({ toolId: tool._id, ...input });
                    setEditing(null);
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{tool.name}</p>
                    <p className="text-xs text-stone-500">
                      {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} · {tool.available ? "Available" : "On loan"}
                    </p>
                    <p className="mt-1 text-sm text-stone-700">{tool.description}</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-secondary" onClick={() => setEditing(tool._id)}>Edit</button>
                    <button className="btn-danger" onClick={() => handleDelete(tool._id)}>Delete</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
