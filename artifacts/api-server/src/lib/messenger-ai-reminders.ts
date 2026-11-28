import { randomUUID } from "node:crypto";
import { logger } from "./logger.ts";
import {
  configuredVapidPublicKey,
  deliverPushSubscriptions,
  hasMessengerPushSchema,
} from "./messenger-web-push.ts";

type ReminderPool = {
  query: <T = any>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }>;
  connect: () => Promise<{
    query: <T = any>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }>;
    release: () => void;
  }>;
};

type ReminderRow = {
  id: string;
  user_id: string;
  text: string;
  due_at: Date | string;
  status: string;
  created_at: Date | string;
  sent_at: Date | string | null;
};

const schemaCache = new WeakMap<object, { checkedAt: number; ready: boolean }>();
const WORKER_INTERVAL_MS = 30_000;

export async function hasAiRemindersSchema(pool: ReminderPool): Promise<boolean> {
  const cached = schemaCache.get(pool);
  if (cached && Date.now() - cached.checkedAt < 15_000) return cached.ready;
  try {
    const result = await pool.query(
      `SELECT count(*)::int AS table_count
       FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = ANY($1::text[])`,
      [["messenger_ai_reminders", "messenger_ai_message_rules"]],
    );
    const ready = Number(result.rows[0]?.table_count) === 2;
    schemaCache.set(pool, { checkedAt: Date.now(), ready });
    return ready;
  } catch {
    schemaCache.set(pool, { checkedAt: Date.now(), ready: false });
    return false;
  }
}

export async function createAiReminder(
  pool: ReminderPool,
  userId: string,
  text: string,
  dueAtValue: string,
  now = Date.now(),
): Promise<{ ok: true; reminder: ReminderRow } | { ok: false; status: number; error: string }> {
  if (!(await hasAiRemindersSchema(pool))) {
    return { ok: false, status: 503, error: "ميزة التذكيرات محتاجة تحديث قاعدة البيانات." };
  }
  const clean = text.trim();
  const dueAt = new Date(dueAtValue);
  if (!clean || clean.length > 300 || Number.isNaN(dueAt.getTime())) {
    return { ok: false, status: 400, error: "نص التذكير أو الميعاد غير صالح." };
  }
  if (dueAt.getTime() < now + 60_000 || dueAt.getTime() > now + 30 * 86_400_000) {
    return { ok: false, status: 400, error: "التذكير لازم يكون بعد دقيقة وحتى 30 يوم." };
  }
  const pending = await pool.query(
    `SELECT count(*)::int AS count FROM messenger_ai_reminders
     WHERE user_id = $1 AND status = 'pending'`,
    [userId],
  );
  if (Number(pending.rows[0]?.count ?? 0) >= 20) {
    return { ok: false, status: 429, error: "وصلت للحد الأقصى، 20 تذكير قيد الانتظار." };
  }
  const result = await pool.query<ReminderRow>(
    `INSERT INTO messenger_ai_reminders (id, user_id, text, due_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, text, due_at, status, created_at, sent_at`,
    [randomUUID(), userId, clean, dueAt.toISOString()],
  );
  return { ok: true, reminder: result.rows[0] };
}

export async function listAiReminders(
  pool: ReminderPool,
  userId: string,
): Promise<{ ok: true; reminders: ReminderRow[] } | { ok: false; status: number; error: string }> {
  if (!(await hasAiRemindersSchema(pool))) {
    return { ok: false, status: 503, error: "ميزة التذكيرات محتاجة تحديث قاعدة البيانات." };
  }
  const result = await pool.query<ReminderRow>(
    `SELECT id, user_id, text, due_at, status, created_at, sent_at
     FROM messenger_ai_reminders
     WHERE user_id = $1 AND status IN ('pending', 'sent')
     ORDER BY due_at ASC LIMIT 50`,
    [userId],
  );
  return { ok: true, reminders: result.rows };
}

export async function cancelAiReminder(
  pool: ReminderPool,
  userId: string,
  reminderId: string,
): Promise<{ ok: true; cancelled: boolean } | { ok: false; status: number; error: string }> {
  if (!(await hasAiRemindersSchema(pool))) {
    return { ok: false, status: 503, error: "ميزة التذكيرات محتاجة تحديث قاعدة البيانات." };
  }
  const result = await pool.query(
    `UPDATE messenger_ai_reminders SET status = 'cancelled'
     WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING id`,
    [reminderId, userId],
  );
  return { ok: true, cancelled: result.rows.length > 0 };
}

export async function processOneDueAiReminder(pool: ReminderPool): Promise<boolean> {
  const connection = await pool.connect();
  let inTransaction = false;
  try {
    await connection.query("BEGIN");
    inTransaction = true;
    const selected = await connection.query<ReminderRow>(
      `SELECT id, user_id, text, due_at, status, created_at, sent_at
       FROM messenger_ai_reminders
       WHERE status = 'pending' AND due_at <= now()
       ORDER BY due_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    const reminder = selected.rows[0];
    if (!reminder) {
      await connection.query("COMMIT");
      inTransaction = false;
      return false;
    }
    await connection.query(
      `UPDATE messenger_ai_reminders SET status = 'sent', sent_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [reminder.id],
    );
    await connection.query("COMMIT");
    inTransaction = false;

    if (configuredVapidPublicKey() && await hasMessengerPushSchema(pool)) {
      const result = await pool.query(
        `SELECT id, user_id, endpoint, p256dh, auth
         FROM messenger_push_subscriptions WHERE user_id = $1`,
        [reminder.user_id],
      );
      await deliverPushSubscriptions(
        pool,
        result.rows,
        {
          title: "⏰ تذكير من Oscar AI",
          body: reminder.text,
          url: `/oscar-messenger/?reminder=${encodeURIComponent(reminder.id)}`,
          tag: `reminder:${reminder.id}`,
        },
        undefined,
        { urgency: "high", TTL: 3600 },
      );
    }
    logger.info({ reminderId: reminder.id }, "Oscar AI reminder delivered");
    return true;
  } catch (error) {
    if (inTransaction) await connection.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export async function startAiReminderWorker(): Promise<void> {
  if (!process.env.ADS_DATABASE_URL) return;
  const { pool } = await import("@workspace/db");
  if (!(await hasAiRemindersSchema(pool))) {
    logger.info("Oscar AI reminder worker is idle until migration 0017 is applied");
    return;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (let count = 0; count < 20; count += 1) {
        if (!(await processOneDueAiReminder(pool))) break;
      }
    } catch {
      logger.warn("Oscar AI reminder worker will retry on the next tick");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), WORKER_INTERVAL_MS);
  timer.unref();
  void tick();
  logger.info({ intervalMs: WORKER_INTERVAL_MS }, "Oscar AI reminder worker started");
}
