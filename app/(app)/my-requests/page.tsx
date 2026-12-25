"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import LoanList from "@/components/LoanList";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">My requests</h1>
      <p className="text-sm text-stone-600">Tools you asked to borrow.</p>
      <LoanList loans={loans} as="borrower" />
    </div>
  );
}
