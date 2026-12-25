import EnsureUser from "@/components/EnsureUser";

// Every page in this folder needs a signed-in user with a Convex users row.
export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return <EnsureUser>{children}</EnsureUser>;
}
