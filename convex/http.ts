import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { verify, requireEnv, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";

// Endpoints that n8n calls. Every request must carry a valid HMAC signature
// made with LENDLOOP_N8N_TO_CONVEX_SECRET, or it is rejected with 401.

const http = httpRouter();

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

async function readVerified(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const raw = await request.text();
  const check = await verify(
    requireEnv("LENDLOOP_N8N_TO_CONVEX_SECRET"),
    request.headers.get(TIMESTAMP_HEADER),
    request.headers.get(SIGNATURE_HEADER),
    raw,
  );
  if (!check.ok) {
    console.warn(`Rejected n8n request: ${check.reason}`);
    return { ok: false, response: json(401, { error: "invalid signature" }) };
  }
  try {
    return { ok: true, body: raw ? JSON.parse(raw) : {} };
  } catch {
    return { ok: false, response: json(400, { error: "invalid JSON" }) };
  }
}

/** Daily reminder workflow: which loans are overdue today? */
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const verified = await readVerified(request);
    if (!verified.ok) return verified.response;
    const body = verified.body as { date?: unknown };
    const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined;
    return json(200, await ctx.runQuery(internal.automation.overdueLoans, { date }));
  }),
});

/** Both workflows report what they did here. Safe to call more than once. */
http.route({
  path: "/n8n/events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const verified = await readVerified(request);
    if (!verified.ok) return verified.response;
    const b = verified.body as Record<string, unknown>;

    const kinds = ["request_notification", "overdue_reminder"] as const;
    const statuses = ["sent", "failed"] as const;
    const kind = kinds.find((k) => k === b.kind);
    const status = statuses.find((s) => s === b.status);
    if (typeof b.loanId !== "string" || typeof b.idempotencyKey !== "string" || !kind || !status) {
      return json(400, { error: "loanId, idempotencyKey, kind and status are required" });
    }

    try {
      const outcome = await ctx.runMutation(internal.automation.recordEvent, {
        loanId: b.loanId as Id<"loans">,
        kind,
        status,
        idempotencyKey: b.idempotencyKey.slice(0, 200),
        channel: typeof b.channel === "string" ? b.channel.slice(0, 40) : "unknown",
        detail: typeof b.detail === "string" ? b.detail : undefined,
      });
      return json(200, outcome);
    } catch {
      // Most likely a malformed loan id. Tell n8n not to retry.
      return json(400, { error: "could not record event" });
    }
  }),
});

export default http;
