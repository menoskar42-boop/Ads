import { randomUUID } from "node:crypto";

type ChatPool = {
  query: <T = any>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }>;
};

type ResponseMode = "auto" | "text" | "voice";
type InputType = "text" | "voice";
type ResponseType = "text" | "voice";

type ChatMessageRow = {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  input_type: InputType;
  response_type: ResponseType | null;
  created_at: Date | string;
};

type ChatConversationRow = {
  id: string;
  response_mode: ResponseMode;
  created_at: Date | string;
  updated_at: Date | string;
};

const schemaCache = new WeakMap<object, { checkedAt: number; ready: boolean }>();

export async function hasOscarAiChatSchema(pool: ChatPool): Promise<boolean> {
  const cached = schemaCache.get(pool);
  if (cached && Date.now() - cached.checkedAt < 15_000) return cached.ready;
  try {
    const result = await pool.query(
      `SELECT count(*)::int AS table_count
       FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = ANY($1::text[])`,
      [["messenger_ai_conversations", "messenger_ai_messages"]],
    );
    const ready = Number(result.rows[0]?.table_count) === 2;
    schemaCache.set(pool, { checkedAt: Date.now(), ready });
    return ready;
  } catch {
    schemaCache.set(pool, { checkedAt: Date.now(), ready: false });
    return false;
  }
}

async function ensureConversation(pool: ChatPool, userId: string): Promise<ChatConversationRow> {
  const result = await pool.query<ChatConversationRow>(
    `INSERT INTO messenger_ai_conversations (id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = messenger_ai_conversations.updated_at
     RETURNING id, response_mode, created_at, updated_at`,
    [randomUUID(), userId],
  );
  return result.rows[0];
}

function publicMessage(row: ChatMessageRow) {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    inputType: row.input_type,
    responseType: row.response_type,
    createdAt: row.created_at,
  };
}

function unavailable() {
  return {
    ok: false as const,
    status: 503,
    error: "ميزة محادثة Oscar AI محتاجة تطبيق تحديث قاعدة البيانات 0018.",
  };
}

export async function getOscarAiChatHistory(
  pool: ChatPool,
  userId: string,
): Promise<
  | { ok: true; conversationId: string; responseMode: ResponseMode; contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> }
  | { ok: false; status: number; error: string }
> {
  if (!(await hasOscarAiChatSchema(pool))) return unavailable();
  const conversation = await ensureConversation(pool, userId);
  const result = await pool.query<ChatMessageRow>(
    `SELECT id, conversation_id, role, content, input_type, response_type, created_at
     FROM messenger_ai_messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 24`,
    [conversation.id],
  );
  const contents = result.rows.reverse().map((row) => ({
    role: row.role === "assistant" ? "model" as const : "user" as const,
    parts: [{ text: row.content }],
  }));
  return { ok: true, conversationId: conversation.id, responseMode: conversation.response_mode, contents };
}

export async function saveOscarAiAssistantMessage(
  pool: ChatPool,
  userId: string,
  conversationId: string,
  contentValue: string,
  responseType: ResponseType,
): Promise<{ ok: true; message: ReturnType<typeof publicMessage> } | { ok: false; status: number; error: string }> {
  const content = contentValue.trim();
  if (!content || content.length > 8_000) {
    return { ok: false, status: 502, error: "Oscar AI رجع رد غير صالح." };
  }
  const result = await pool.query<ChatMessageRow>(
    `INSERT INTO messenger_ai_messages
       (id, conversation_id, role, content, input_type, response_type)
     SELECT $1, c.id, 'assistant', $4, 'text', $5
     FROM messenger_ai_conversations c
     WHERE c.id = $2 AND c.user_id = $3
     RETURNING id, conversation_id, role, content, input_type, response_type, created_at`,
    [randomUUID(), conversationId, userId, content, responseType],
  );
  if (!result.rows[0]) return { ok: false, status: 404, error: "محادثة Oscar AI غير موجودة." };
  await pool.query(
    "UPDATE messenger_ai_conversations SET updated_at = now() WHERE id = $1 AND user_id = $2",
    [conversationId, userId],
  );
  return { ok: true, message: publicMessage(result.rows[0]) };
}

export async function getOscarAiChat(
  pool: ChatPool,
  userId: string,
): Promise<
  | { ok: true; conversation: { id: string; responseMode: ResponseMode; createdAt: Date | string; updatedAt: Date | string }; messages: ReturnType<typeof publicMessage>[] }
  | { ok: false; status: number; error: string }
> {
  if (!(await hasOscarAiChatSchema(pool))) return unavailable();
  const conversation = await ensureConversation(pool, userId);
  const result = await pool.query<ChatMessageRow>(
    `SELECT id, conversation_id, role, content, input_type, response_type, created_at
     FROM messenger_ai_messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
    [conversation.id],
  );
  return {
    ok: true,
    conversation: {
      id: conversation.id,
      responseMode: conversation.response_mode,
      createdAt: conversation.created_at,
      updatedAt: conversation.updated_at,
    },
    messages: result.rows.reverse().map(publicMessage),
  };
}

export async function searchOscarAiChatMessages(
  pool: ChatPool,
  userId: string,
  queryValue: string,
): Promise<
  | { ok: true; results: ReturnType<typeof publicMessage>[] }
  | { ok: false; status: number; error: string }
> {
  if (!(await hasOscarAiChatSchema(pool))) return unavailable();
  const query = queryValue.trim().slice(0, 80);
  if (query.length < 2) {
    return { ok: false, status: 400, error: "اكتب حرفين على الأقل للبحث." };
  }
  const escaped = query.replace(/[\\%_]/g, (character) => `\\${character}`);
  const result = await pool.query<ChatMessageRow>(
    `SELECT m.id, m.conversation_id, m.role, m.content, m.input_type, m.response_type, m.created_at
     FROM messenger_ai_messages m
     JOIN messenger_ai_conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND m.content ILIKE $2 ESCAPE '\\\\'
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 100`,
    [userId, `%${escaped}%`],
  );
  return { ok: true, results: result.rows.map(publicMessage) };
}

export async function updateOscarAiChatResponseMode(
");
  const result = await pool.query<ChatMessageRow>(
    `SELECT m.id, m.conversation_id, m.role, m.content, m.input_type, m.response_type, m.created_at
     FROM messenger_ai_messages m
     JOIN messenger_ai_conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND m.content ILIKE $2 ESCAPE '\\\\'
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 100`,
    [userId, `%${escaped}%`],
  );
  return { ok: true, results: result.rows.map(publicMessage) };
}

export async function updateOscarAiChatResponseMode(
  pool: ChatPool,
  userId: string,
  mode: ResponseMode,
): Promise<{ ok: true; responseMode: ResponseMode } | { ok: false; status: number; error: string }> {
  if (!(await hasOscarAiChatSchema(pool))) return unavailable();
  const conversation = await ensureConversation(pool, userId);
  const result = await pool.query<{ response_mode: ResponseMode }>(
    `UPDATE messenger_ai_conversations
     SET response_mode = $2, updated_at = now()
     WHERE id = $1 AND user_id = $3
     RETURNING response_mode`,
    [conversation.id, mode, userId],
  );
  return { ok: true, responseMode: result.rows[0].response_mode };
}

export async function createOscarAiChatMessage(
  pool: ChatPool,
  userId: string,
  contentValue: string,
  inputType: InputType,
  responseType: ResponseType | null,
): Promise<
  | { ok: true; conversationId: string; message: ReturnType<typeof publicMessage> }
  | { ok: false; status: number; error: string }
> {
  if (!(await hasOscarAiChatSchema(pool))) return unavailable();
  const content = contentValue.trim();
  if (!content || content.length > 8_000) {
    return { ok: false, status: 400, error: "الرسالة فاضية أو أطول من 8000 حرف." };
  }
  const conversation = await ensureConversation(pool, userId);
  const result = await pool.query<ChatMessageRow>(
    `INSERT INTO messenger_ai_messages
       (id, conversation_id, role, content, input_type, response_type)
     VALUES ($1, $2, 'user', $3, $4, $5)
     RETURNING id, conversation_id, role, content, input_type, response_type, created_at`,
    [randomUUID(), conversation.id, content, inputType, responseType],
  );
  await pool.query(
    "UPDATE messenger_ai_conversations SET updated_at = now() WHERE id = $1 AND user_id = $2",
    [conversation.id, userId],
  );
  return {
    ok: true,
    conversationId: conversation.id,
    message: publicMessage(result.rows[0]),
  };
}
