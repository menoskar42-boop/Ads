import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  cancelAiReminder,
  createAiReminder,
  hasAiRemindersSchema,
  listAiReminders,
  processOneDueAiReminder,
} from "../src/lib/messenger-ai-reminders.ts";
import {
  createAiMessageRule,
  deleteAiMessageRule,
  hasAiMessageRulesSchema,
  listAiMessageRules,
  processIncomingAiMessageRules,
} from "../src/lib/messenger-ai-rules.ts";

function fakePool(overrides = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (overrides.query) return overrides.query(sql, values, calls);
      if (sql.includes("information_schema.tables")) return { rows: [{ table_count: 2, count: 2 }] };
      if (sql.includes("count(*)::int AS count") && sql.includes("messenger_ai_reminders")) return { rows: [{ count: 0 }] };
      if (sql.includes("count(*)::int AS count") && sql.includes("messenger_ai_message_rules")) return { rows: [{ count: 0 }] };
      if (sql.includes("SELECT id FROM messenger_conversations")) return { rows: [{ id: values[0] }] };
      if (sql.includes("INSERT INTO messenger_ai_reminders")) return { rows: [{ id: values[0], user_id: values[1], text: values[2], due_at: values[3], status: "pending" }] };
      if (sql.includes("INSERT INTO messenger_ai_message_rules")) return { rows: [] };
      if (sql.includes("SELECT r.id")) return { rows: [{ id: "rule-1", contact_name: "سنا", action: "ring" }] };
      if (sql.includes("UPDATE messenger_ai_reminders")) return { rows: [{ id: values[0] }] };
      if (sql.includes("DELETE FROM messenger_ai_message_rules")) return { rows: [{ id: values[0] }] };
      return { rows: [] };
    },
    async connect() {
      return {
        query: pool.query.bind(pool),
        release() {},
      };
    },
  };
  return pool;
}

test("reminder schema remains optional and reports migration requirement", async () => {
  const pool = fakePool({ query: async (sql) => sql.includes("information_schema.tables") ? { rows: [{ table_count: 0 }] } : { rows: [] } });
  assert.equal(await hasAiRemindersSchema(pool), false);
  const result = await createAiReminder(pool, "owner", "اجتماع", new Date(Date.now() + 60_000).toISOString());
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
});

test("reminder validates time, caps pending count and inserts only for its owner", async () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const pool = fakePool();
  const tooSoon = await createAiReminder(pool, "owner", "اجتماع", new Date(now + 30_000).toISOString(), now);
  assert.equal(tooSoon.ok, false);
  const tooLate = await createAiReminder(pool, "owner", "اجتماع", new Date(now + 31 * 86_400_000).toISOString(), now);
  assert.equal(tooLate.ok, false);
  const created = await createAiReminder(pool, "owner", "اجتماع", new Date(now + 5 * 60_000).toISOString(), now);
  assert.equal(created.ok, true);
  const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO messenger_ai_reminders"));
  assert.equal(insert.values[1], "owner");
  assert.equal(insert.values[2], "اجتماع");
});

test("reminder list and cancel are scoped to the signed-in owner", async () => {
  const pool = fakePool();
  await listAiReminders(pool, "owner-a");
  const list = pool.calls.find((call) => call.sql.includes("FROM messenger_ai_reminders"));
  assert.ok(list.sql.includes("user_id = $1"));
  assert.deepEqual(list.values, ["owner-a"]);
  await cancelAiReminder(pool, "owner-a", "reminder-1");
  const cancel = pool.calls.find((call) => call.sql.includes("UPDATE messenger_ai_reminders"));
  assert.ok(cancel.sql.includes("id = $1 AND user_id = $2"));
  assert.deepEqual(cancel.values, ["reminder-1", "owner-a"]);
});

test("message-rule schema is optional and rules are limited to conversations the user owns", async () => {
  const missing = fakePool({ query: async (sql) => sql.includes("information_schema.tables") ? { rows: [{ count: 0 }] } : { rows: [] } });
  assert.equal(await hasAiMessageRulesSchema(missing), false);
  const blocked = await createAiMessageRule(missing, "owner", "conversation", "ring", null, false);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 503);

  const pool = fakePool();
  const created = await createAiMessageRule(pool, "owner", "conversation", "reply", "أنا مشغول", false);
  assert.equal(created.ok, true);
  const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO messenger_ai_message_rules"));
  assert.deepEqual(insert.values.slice(1), ["owner", "conversation", "reply", "أنا مشغول", false]);
  assert.match(insert.sql, /interval '24 hours'/);
});

test("message-rule listing and deletion are scoped to the rule owner", async () => {
  const pool = fakePool();
  const listed = await listAiMessageRules(pool, "owner-a");
  assert.equal(listed.ok, true);
  const select = pool.calls.find((call) => call.sql.includes("FROM messenger_ai_message_rules r"));
  assert.ok(select.sql.includes("r.user_id = $1"));
  assert.deepEqual(select.values, ["owner-a"]);
  await deleteAiMessageRule(pool, "owner-a", "rule-1");
  const deletion = pool.calls.find((call) => call.sql.includes("DELETE FROM messenger_ai_message_rules"));
  assert.ok(deletion.sql.includes("id = $1 AND user_id = $2"));
  assert.deepEqual(deletion.values, ["rule-1", "owner-a"]);
});

test("due reminder worker claims one row with SKIP LOCKED and marks it sent", async () => {
  const previous = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT,
  };
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
  const calls = [];
  const connection = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("FOR UPDATE SKIP LOCKED")) {
        return { rows: [{ id: "r-1", user_id: "u-1", text: "اجتماع", due_at: new Date(), status: "pending" }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    async query(sql, values = []) { calls.push({ sql, values }); return { rows: [] }; },
    async connect() { return connection; },
  };
  try {
    assert.equal(await processOneDueAiReminder(pool), true);
    assert.ok(calls.some((call) => call.sql.includes("FOR UPDATE SKIP LOCKED")));
    assert.ok(calls.some((call) => call.sql.includes("SET status = 'sent'")));
    assert.ok(calls.some((call) => call.sql === "COMMIT"));
  } finally {
    if (previous.publicKey !== undefined) process.env.VAPID_PUBLIC_KEY = previous.publicKey;
    if (previous.privateKey !== undefined) process.env.VAPID_PRIVATE_KEY = previous.privateKey;
    if (previous.subject !== undefined) process.env.VAPID_SUBJECT = previous.subject;
  }
});

test("incoming AI auto-replies cannot loop and rules enforce block and cooldown guards", async () => {
  const pool = fakePool();
  await processIncomingAiMessageRules(pool, "conversation", "sender", "🤖 رد تلقائى من Oscar AI: حاضر");
  assert.equal(pool.calls.length, 0);
  const source = readFileSync(new URL("../src/lib/messenger-ai-rules.ts", import.meta.url), "utf8");
  assert.match(source, /isMessengerUserBlocked\(pool, senderId, rule\.user_id\)/);
  assert.match(source, /interval '10 minutes'/);
  assert.match(source, /interval '5 seconds'/);
  assert.match(source, /DELETE FROM messenger_ai_message_rules/);
  assert.match(source, /🤖 رد تلقائى من Oscar AI:/);
});
