"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import LoanList from "@/components/LoanList";

export default function IncomingRequestsPage() {
  const loans = useQuery(api.loans.incoming);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Incoming requests</h1>
      <p className="text-sm text-stone-600">Requests and loans on your tools.</p>
      <LoanList loans={loans} as="owner" />
    </div>
  );
}
