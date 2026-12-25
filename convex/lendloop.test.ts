import { convexTest } from "convex-test";
import { describe, expect, test, beforeEach } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { sign } from "./lib/hmac";
import { todayUtc } from "./lib/dates";

const N8N_SECRET = "test-n8n-to-convex-secret";

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice", name: "Alice", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob", email: "bob@example.com" });
  const carol = t.withIdentity({ subject: "carol", name: "Carol", email: "carol@example.com" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  await carol.mutation(api.users.store, {});
  const drillId = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V with two batteries",
  });
  return { t, alice, bob, carol, drillId };
}

beforeEach(() => {
  process.env.LENDLOOP_N8N_TO_CONVEX_SECRET = N8N_SECRET;
  delete process.env.N8N_REQUEST_WEBHOOK_URL; // no outgoing webhook in tests
});

describe("public page", () => {
  test("shows only name and category, and hides tools that are on loan", async () => {
    const { t, alice, bob, drillId } = await setup();
    let list = await t.query(api.tools.listPublic, {});
    expect(list).toEqual([{ _id: drillId, name: "Cordless drill", category: "power_tools" }]);

    const today = todayUtc();
    const loanId = await bob.mutation(api.loans.request, { toolId: drillId, startDate: today, endDate: today });
    await alice.mutation(api.loans.decide, { loanId, decision: "approved" });
    list = await t.query(api.tools.listPublic, {});
    expect(list).toEqual([]);
  });

  test("signed-in lists need a signed-in user", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.listAll, {})).rejects.toThrow(/sign in/);
  });
});

describe("listings access control", () => {
  test("only the owner can edit; admins can remove any listing", async () => {
    const { t, bob, carol, drillId } = await setup();
    const update = { toolId: drillId, name: "Mine now", category: "garden", condition: "worn", description: "x" } as const;
    await expect(bob.mutation(api.tools.update, update)).rejects.toThrow(/own tools/);
    await expect(bob.mutation(api.tools.remove, { toolId: drillId })).rejects.toThrow(/own tools/);

    await t.mutation(internal.users.promoteToAdmin, { email: "carol@example.com" });
    await carol.mutation(api.tools.remove, { toolId: drillId });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });

  test("new users can't make themselves admin", async () => {
    const { bob } = await setup();
    const me = await bob.query(api.users.me, {});
    expect(me?.role).toBe("user");
    await expect(bob.query(api.loans.all, {})).rejects.toThrow(/Admins only/);
    await expect(bob.query(api.admin.listUsers, {})).rejects.toThrow(/Admins only/);
  });
});

describe("borrowing", () => {
  test("request, approve, return", async () => {
    const { alice, bob, drillId } = await setup();
    const start = addDays(todayUtc(), 1);
    const loanId = await bob.mutation(api.loans.request, { toolId: drillId, startDate: start, endDate: addDays(start, 2) });

    // The borrower can't approve their own request; only the owner can.
    await expect(bob.mutation(api.loans.decide, { loanId, decision: "approved" })).rejects.toThrow(/owner/);
    await alice.mutation(api.loans.decide, { loanId, decision: "approved" });

    expect((await alice.query(api.loans.incoming, {}))[0].status).toBe("approved");
    expect((await bob.query(api.loans.myRequests, {}))[0].status).toBe("approved");

    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/owner/);
    await alice.mutation(api.loans.markReturned, { loanId });
    expect((await bob.query(api.loans.myRequests, {}))[0].status).toBe("returned");
  });

  test("rejects own tool, past dates and overlapping dates", async () => {
    const { alice, bob, carol, drillId } = await setup();
    const today = todayUtc();
    await expect(alice.mutation(api.loans.request, { toolId: drillId, startDate: today, endDate: today })).rejects.toThrow(/own tool/);
    await expect(
      bob.mutation(api.loans.request, { toolId: drillId, startDate: addDays(today, -1), endDate: today }),
    ).rejects.toThrow(/past/);

    const loanId = await bob.mutation(api.loans.request, { toolId: drillId, startDate: today, endDate: addDays(today, 3) });
    await alice.mutation(api.loans.decide, { loanId, decision: "approved" });
    await expect(
      carol.mutation(api.loans.request, { toolId: drillId, startDate: addDays(today, 2), endDate: addDays(today, 4) }),
    ).rejects.toThrow(/already lent out/);
  });
});

describe("n8n integration", () => {
  async function signedFetch(t: ReturnType<typeof convexTest>, path: string, payload: unknown, secret = N8N_SECRET) {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    return await t.fetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-lendloop-timestamp": timestamp,
        "x-lendloop-signature": await sign(secret, timestamp, body),
      },
      body,
    });
  }

  async function overdueLoan() {
    const ctx = await setup();
    const loanId = await ctx.t.run(async (db) => {
      const tool = await db.db.get("tools", ctx.drillId);
      const bobRow = await db.db.query("users").withIndex("by_email", (q) => q.eq("email", "bob@example.com")).unique();
      return await db.db.insert("loans", {
        toolId: ctx.drillId,
        ownerId: tool!.ownerId,
        borrowerId: bobRow!._id,
        startDate: addDays(todayUtc(), -5),
        endDate: addDays(todayUtc(), -2),
        status: "approved",
      });
    });
    return { ...ctx, loanId };
  }

  test("rejects requests with a wrong signature", async () => {
    const { t } = await setup();
    const res = await signedFetch(t, "/n8n/overdue-loans", {}, "wrong-secret");
    expect(res.status).toBe(401);
  });

  test("returns overdue loans with only the fields n8n needs", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedFetch(t, "/n8n/overdue-loans", {});
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.loans).toHaveLength(1);
    expect(data.loans[0]).toEqual({
      loanId,
      reminderKey: `overdue:${loanId}:${todayUtc()}`,
      toolName: "Cordless drill",
      endDate: addDays(todayUtc(), -2),
      daysOverdue: 2,
      borrower: { firstName: "Bob", email: "bob@example.com" },
    });
  });

  test("reminder write-back is idempotent and stops a second reminder the same day", async () => {
    const { t, loanId } = await overdueLoan();
    const event = {
      loanId,
      kind: "overdue_reminder",
      status: "sent",
      idempotencyKey: `overdue:${loanId}:${todayUtc()}`,
      channel: "mock-log",
    };
    const first = await (await signedFetch(t, "/n8n/events", event)).json();
    const retry = await (await signedFetch(t, "/n8n/events", event)).json();
    expect(first.result).toBe("created");
    expect(retry.result).toBe("duplicate");

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);

    const again = await (await signedFetch(t, "/n8n/overdue-loans", {})).json();
    expect(again.loans).toHaveLength(0);
  });
});
