import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { sign, requireEnv, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";

const MAX_ATTEMPTS = 5;

/**
 * Sends a signed loan event to the n8n "request notification" webhook.
 * Retries with exponential backoff (2s, 4s, 8s, 16s). If every attempt
 * fails, it records a "failed" automation event so the problem is visible
 * on the loan instead of failing silently.
 */
export const sendLoanEvent = internalAction({
  args: {
    loanId: v.id("loans"),
    event: v.union(
      v.literal("requested"),
      v.literal("approved"),
      v.literal("declined"),
      v.literal("cancelled"),
      v.literal("returned"),
    ),
    attempt: v.number(),
  },
  handler: async (ctx, { loanId, event, attempt }) => {
    const webhookUrl = process.env.N8N_REQUEST_WEBHOOK_URL;
    if (!webhookUrl) {
      console.warn("N8N_REQUEST_WEBHOOK_URL is not set; skipping notification.");
      return;
    }
    const secret = requireEnv("LENDLOOP_CONVEX_TO_N8N_SECRET");

    const data = await ctx.runQuery(internal.automation.loanEventPayload, { loanId });
    if (!data) return;

    // The idempotency key names this exact change, so n8n retries of the same
    // event are recognised when they write back.
    const payload = { event, idempotencyKey: `notify:${loanId}:${event}`, ...data };
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();

    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: await sign(secret, timestamp, body),
        },
        body,
      });
      if (!res.ok) throw new Error(`n8n responded ${res.status}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt < MAX_ATTEMPTS) {
        const delayMs = 1000 * 2 ** attempt;
        console.warn(`Notification for ${loanId} failed (attempt ${attempt}): ${message}. Retrying in ${delayMs}ms.`);
        await ctx.scheduler.runAfter(delayMs, internal.notify.sendLoanEvent, { loanId, event, attempt: attempt + 1 });
        return;
      }
      console.error(`Notification for ${loanId} failed after ${attempt} attempts: ${message}`);
      await ctx.runMutation(internal.automation.recordEvent, {
        loanId,
        kind: "request_notification",
        status: "failed",
        idempotencyKey: payload.idempotencyKey,
        channel: "webhook",
        detail: `Could not reach n8n: ${message}`,
      });
    }
  },
});
