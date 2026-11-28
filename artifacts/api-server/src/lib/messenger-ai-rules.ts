import { randomUUID } from "node:crypto";
import { logger } from "./logger.ts";
import {
  configuredVapidPublicKey,
  deliverPushSubscriptions,
  hasMessengerPushSchema,
} from "./messenger-web-push.ts";
import { hasMessengerBlocksSchema, isMessengerUserBlocked } from "./messenger-blocks.ts";

type RulePool = {
  query: <T = any>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }>;
  connect: () => Promise<{
    query: <T = any>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }>;
    release: () => void;
  }>;
};

type RuleRow = {
  id: string;
  user_id: string;
  conversation_id: string;
  action: "ring" | "reply";
  reply_text: string | null;
  repeat: boolean;
  expires_at: Date | string | null;
  last_fired_at: Date | string | null;
  sender_name: string;
  push_show_preview: boolean;
};

const schemaCache = new WeakMap<object, { checkedAt: number; ready: boolean }>();

export async function hasAiMessageRulesSchema(pool: RulePool): Promise<boolean> {
  const cached = schemaCache.get(pool);
  if (cached && Date.now() - cached.checkedAt < 15_000) return cached.ready;
  try {
    const result = await pool.query(
      `SELECT count(*)::int AS count FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = ANY($1::text[])`,
      [["messenger_ai_message_rules", "messenger_conversations"]],
    );
    const ready = Number(result.rows[0]?.count) === 2;
    schemaCache.set(pool, { checkedAt: Date.now(), ready });
    return ready;
  } catch {
    schemaCache.set(pool, { checkedAt: Date.now(), ready: false });
    return false;
  }
}

export async function createAiMessageRule(
  pool: RulePool,
  userId: string,
  conversationId: string,
  action: "ring" | "reply",
  replyText: string | null,
  repeat: boolean,
): Promise<{ ok: true; id: string } | { ok: false; status: number; error: string }> {
  if (!(await hasAiMessageRulesSchema(pool))) {
    return { ok: false, status: 503, error: "قواعد الرسائل محتاجة تحديث قاعدة البيانات." };
  }
  if (action !== "ring" && action !== "reply") {
    return { ok: false, status: 400, error: "نوع القاعدة غير صالح." };
  }
  const cleanReply = replyText?.trim() ?? "";
  if (action === "reply" && (!cleanReply || cleanReply.length > 300)) {
    return { ok: false, status: 400, error: "نص الرد التلقائي لازم يكون من 1 إلى 300 حرف." };
  }
  const conversation = await pool.query(
    `SELECT id FROM messenger_conversations
     WHERE id = $1 AND $2 IN (user_a, user_b)`,
    [conversationId, userId],
  );
  if (!conversation.rows.length) return { ok: false, status: 404, error: "المحادثة غير موجودة." };
  const count = await pool.query(
    `SELECT count(*)::int AS count FROM messenger_ai_message_rules
     WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
    [userId],
  );
  if (Number(count.rows[0]?.count ?? 0) >= 10) {
    return { ok: false, status: 429, error: "وصلت للحد الأقصى، 10 قواعد رسائل." };
  }
  const id = randomUUID();
  await pool.query(
    `INSERT INTO messenger_ai_message_rules
       (id, user_id, conversation_id, action, reply_text, repeat, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 THEN NULL ELSE now() + interval '24 hours' END)`,
    [id, userId, conversationId, action, action === "reply" ? cleanReply : null, repeat],
  );
  return { ok: true, id };
}

export async function listAiMessageRules(
  pool: RulePool,
  userId: string,
): Promise<{ ok: true; rules: Array<Record<string, unknown>> } | { ok: false; status: number; error: string }> {
  if (!(await hasAiMessageRulesSchema(pool))) {
    return { ok: false, status: 503, error: "قواعد الرسائل محتاجة تحديث قاعدة البيانات." };
  }
  const result = await pool.query(
    `SELECT r.id, r.conversation_id, r.action, r.reply_text, r.repeat,
            r.expires_at, r.created_at, r.last_fired_at,
            peer.display_name AS contact_name
     FROM messenger_ai_message_rules r
     JOIN messenger_conversations c ON c.id = r.conversation_id
     JOIN messenger_profiles peer ON peer.user_id =
       CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     WHERE r.user_id = $1
       AND (r.expires_at IS NULL OR r.expires_at > now())
     ORDER BY r.created_at DESC LIMIT 20`,
    [userId],
  );
  return { ok: true, rules: result.rows };
}

export async function deleteAiMessageRule(
  pool: RulePool,
  userId: string,
  ruleId: string,
): Promise<{ ok: true; deleted: boolean } | { ok: false; status: number; error: string }> {
  if (!(await hasAiMessageRulesSchema(pool))) {
    return { ok: false, status: 503, error: "قواعد الرسائل محتاجة تحديث قاعدة البيانات." };
  }
  const result = await pool.query(
    `DELETE FROM messenger_ai_message_rules WHERE id = $1 AND user_id = $2 RETURNING id`,
    [ruleId, userId],
  );
  return { ok: true, deleted: result.rows.length > 0 };
}

/** Run after the original incoming message is safely persisted. Rule failures never affect delivery. */
export async function processIncomingAiMessageRules(
  pool: RulePool,
  conversationId: string,
  senderId: string,
  body: string,
): Promise<void> {
  if (!body || body.startsWith("🤖") || !(await hasAiMessageRulesSchema(pool))) return;
  try {
    const rules = await pool.query<RuleRow>(
      `SELECT r.id, r.user_id, r.conversation_id, r.action, r.reply_text,
              r.repeat, r.expires_at, r.last_fired_at,
              sender.display_name AS sender_name,
              recipient.push_show_preview
       FROM messenger_ai_message_rules r
       JOIN messenger_conversations c ON c.id = r.conversation_id
       JOIN messenger_profiles sender ON sender.user_id = $2
       JOIN messenger_profiles recipient ON recipient.user_id = r.user_id
       WHERE r.conversation_id = $1
         AND r.user_id IN (c.user_a, c.user_b)
         AND r.user_id <> $2
         AND (r.expires_at IS NULL OR r.expires_at > now())
       ORDER BY r.created_at ASC LIMIT 10`,
      [conversationId, senderId],
    );
    for (const rule of rules.rows) {
      try {
        if (await hasMessengerBlocksSchema(pool) &&
            await isMessengerUserBlocked(pool, senderId, rule.user_id)) continue;

        const claimed = await pool.query(
          `UPDATE messenger_ai_message_rules
           SET last_fired_at = now()
           WHERE id = $1
             AND (
               last_fired_at IS NULL
               OR (action = 'reply' AND last_fired_at < now() - interval '10 minutes')
               OR (action = 'ring' AND last_fired_at < now() - interval '5 seconds')
             )
           RETURNING id`,
          [rule.id],
        );
        if (!claimed.rows.length) continue;

        if (rule.action === "reply" && rule.reply_text) {
          const clientMessageId = `ai-rule-${rule.id}-${randomUUID()}`;
          const inserted = await pool.query(
            `INSERT INTO messenger_messages
               (id, conversation_id, sender_id, client_message_id, body)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [randomUUID(), conversationId, rule.user_id, clientMessageId, `🤖 رد تلقائى من Oscar AI: ${rule.reply_text}`],
          );
          if (inserted.rows[0]) {
            await pool.query(`UPDATE messenger_conversations SET updated_at = now() WHERE id = $1`, [conversationId]);
            const { notifyConversationMessage } = await import("./messenger-web-push.ts");
            void notifyConversationMessage(pool, {
              conversationId,
              senderId: rule.user_id,
              messageType: "text",
              body: `🤖 رد تلقائى من Oscar AI: ${rule.reply_text}`,
              messageId: String(inserted.rows[0].id),
            });
          }
        } else if (rule.action === "ring" && configuredVapidPublicKey() && await hasMessengerPushSchema(pool)) {
          const subscriptions = await pool.query(
            `SELECT id, user_id, endpoint, p256dh, auth
             FROM messenger_push_subscriptions WHERE user_id = $1`,
            [rule.user_id],
          );
          if (subscriptions.rows.length) {
            await deliverPushSubscriptions(
              pool,
              subscriptions.rows,
              {
                title: `📞 رسالة من ${rule.sender_name}`,
                body: rule.push_show_preview ? body.slice(0, 100) : "رسالة جديدة",
                url: `/oscar-messenger/chat/${encodeURIComponent(conversationId)}`,
                tag: `rule:${rule.id}`,
              },
              undefined,
              { urgency: "high", TTL: 45 },
            );
          }
        }

        if (rule.repeat) {
          await pool.query(`UPDATE messenger_ai_message_rules SET last_fired_at = now() WHERE id = $1`, [rule.id]);
        } else {
          await pool.query(`DELETE FROM messenger_ai_message_rules WHERE id = $1 AND user_id = $2`, [rule.id, rule.user_id]);
        }
      } catch {
        logger.warn("Oscar AI message rule failed without interrupting message delivery");
      }
    }
  } catch {
    logger.warn("Oscar AI message rules could not be checked");
  }
}
