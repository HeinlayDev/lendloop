"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { STATUS_STYLES, errorMessage, timeAgo } from "@/lib/labels";

type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

const AUTOMATION_LABELS = {
  request_notification: "Notification",
  overdue_reminder: "Reminder",
} as const;

/**
 * One list component for "My requests", "Incoming requests" and the admin view.
 * `as` decides which buttons appear; the backend checks the same rules again.
 */
export default function LoanList({ loans, as }: { loans: Loan[] | undefined; as: "borrower" | "owner" | "admin" }) {
  const decide = useMutation(api.loans.decide);
  const cancel = useMutation(api.loans.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (loans === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (loans.length === 0) return <p className="text-sm text-stone-500">Nothing here yet.</p>;

  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <ul className="space-y-3">
        {loans.map((loan) => {
          const id = loan._id as Id<"loans">;
          return (
            <li key={loan._id} className="card space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{loan.toolName}</p>
                  <p className="text-sm text-stone-600">
                    {loan.startDate} → {loan.endDate} ·{" "}
                    {as === "borrower" ? `from ${loan.ownerName}` : as === "owner" ? `for ${loan.borrowerName}` : `${loan.ownerName} → ${loan.borrowerName}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {loan.overdue && <span className="badge bg-red-100 text-red-800">Overdue</span>}
                  <span className={`badge ${STATUS_STYLES[loan.status]}`}>{loan.status}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {as === "owner" && loan.status === "pending" && (
                  <>
                    <button className="btn-primary" onClick={() => run(() => decide({ loanId: id, decision: "approved" }))}>
                      Approve
                    </button>
                    <button className="btn-secondary" onClick={() => run(() => decide({ loanId: id, decision: "declined" }))}>
                      Decline
                    </button>
                  </>
                )}
                {as === "owner" && loan.status === "approved" && (
                  <button className="btn-secondary" onClick={() => run(() => markReturned({ loanId: id }))}>
                    Mark returned
                  </button>
                )}
                {as === "borrower" && loan.status === "pending" && (
                  <button className="btn-secondary" onClick={() => run(() => cancel({ loanId: id }))}>
                    Cancel request
                  </button>
                )}
              </div>

              {loan.automation.length > 0 && (
                <ul className="border-t border-stone-100 pt-2 text-xs text-stone-500">
                  {loan.automation.map((event) => (
                    <li key={event._id}>
                      {AUTOMATION_LABELS[event.kind]} {event.status === "sent" ? "sent" : "failed"} {timeAgo(event.occurredAt)}
                      {event.channel ? ` (${event.channel})` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
