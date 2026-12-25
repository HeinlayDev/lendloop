"use client";

import Link from "next/link";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

function AppNav() {
  const me = useQuery(api.users.me);
  const links = [
    { href: "/tools", label: "Browse" },
    { href: "/my-listings", label: "My listings" },
    { href: "/my-requests", label: "My requests" },
    { href: "/incoming", label: "Incoming" },
  ];
  if (me?.role === "admin") links.push({ href: "/admin", label: "Admin" });
  return (
    <nav className="flex flex-wrap items-center gap-4 text-sm">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className="text-stone-700 hover:text-emerald-700">
          {l.label}
        </Link>
      ))}
      <UserButton />
    </nav>
  );
}

export default function Header() {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="text-lg font-semibold text-emerald-800">
          LendLoop
        </Link>
        <Authenticated>
          <AppNav />
        </Authenticated>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className="btn-primary">Sign in to lend or borrow</button>
          </SignInButton>
        </Unauthenticated>
      </div>
    </header>
  );
}
