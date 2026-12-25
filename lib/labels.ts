// Display labels for the values stored in Convex.
export const CATEGORY_LABELS = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  other: "Other",
} as const;

export const CONDITION_LABELS = {
  new: "New",
  good: "Good",
  fair: "Fair",
  worn: "Worn",
} as const;

export type Category = keyof typeof CATEGORY_LABELS;
export type Condition = keyof typeof CONDITION_LABELS;

export const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[];
export const CONDITIONS = Object.keys(CONDITION_LABELS) as Condition[];

export const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  declined: "bg-stone-200 text-stone-700",
  cancelled: "bg-stone-200 text-stone-700",
  returned: "bg-sky-100 text-sky-800",
};

/** Convex errors thrown with ConvexError carry a friendly message in `data`. */
export function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "data" in err && typeof (err as { data: unknown }).data === "string") {
    return (err as { data: string }).data;
  }
  return "Something went wrong. Please try again.";
}

export function timeAgo(ms: number): string {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
