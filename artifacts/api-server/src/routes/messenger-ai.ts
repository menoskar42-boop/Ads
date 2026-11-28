import { getAuth } from "@clerk/express";
import express, { Router, type Request, type RequestHandler } from "express";
import {
  createGeminiLiveToken,
  endGeminiLiveSession,
  parseGeminiLiveOptions,
  type GeminiLiveTokenResult,
} from "../lib/messenger-ai-live.ts";
import { synthesizeGeminiSpeech } from "../lib/messenger-ai-tts.ts";
import {
  createOscarAiChatMessage,
  getOscarAiChat,
  getOscarAiChatHistory,
  saveOscarAiAssistantMessage,
  searchOscarAiChatMessages,
  updateOscarAiChatResponseMode,
} from "../lib/messenger-ai-chat.ts";
import {
  cancelAiReminder,
  createAiReminder,
  listAiReminders,
} from "../lib/messenger-ai-reminders.ts";
import {
  createAiMessageRule,
  deleteAiMessageRule,
  listAiMessageRules,
} from "../lib/messenger-ai-rules.ts";
import {
  baseAudioType,
  listenAndRespond,
  listenAndReplyForCall,
  parseTurnUpload,
  reserveTurn,
  respondTurn,
  TURN_DAILY_LIMIT,
  TURN_MAX_AUDIO_BYTES,
  TURN_MAX_CONTEXT_BYTES,
  type Usage,
} from "../lib/messenger-ai-turn.ts";

type Dependencies = {
  getUserId?: (req: Request) => string | null;
  getApiKey?: () => string | undefined;
  createToken?: (userId: string) => Promise<GeminiLiveTokenResult>;
  fetcher?: typeof fetch;
};

export function createMessengerAiRouter(dependencies: Dependencies = {}) {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });

  const requireAuth: RequestHandler = (req, res, next) => {
    const userId = dependencies.getUserId
      ? dependencies.getUserId(req)
      : getAuth(req).userId;
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    res.locals.userId = userId;
    next();
  };

  const reminderPool = async () => {
    if (!process.env.ADS_DATABASE_URL) return null;
    const db = await import("@workspace/db");
    return db.pool;
  };

  const parseTurnBody: RequestHandler = (req, res, next) => {
    express.raw({
      type: "application/octet-stream",
      limit: TURN_MAX_AUDIO_BYTES + TURN_MAX_CONTEXT_BYTES + 4,
    })(req, res, (error: unknown) => {
      if (error) {
        res.status(413).json({ error: "التسجيل أطول من اللازم." });
        return;
      }
      next();
    });
  };

  router.post("/messenger/ai/tools/remind", requireAuth, async (req, res) => {
    if (req.body?.confirmed !== true) {
      res.status(400).json({ error: "لازم تأكد التذكير الأول." });
      return;
    }
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await createAiReminder(
      pool,
      String(res.locals.userId),
      typeof req.body?.text === "string" ? req.body.text : "",
      typeof req.body?.dueAt === "string" ? req.body.dueAt : "",
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ reminder: result.reminder });
  });

  router.get("/messenger/ai/reminders", requireAuth, async (_req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await listAiReminders(pool, String(res.locals.userId));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ reminders: result.reminders });
  });

  router.post("/messenger/ai/reminders/:id/cancel", requireAuth, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await cancelAiReminder(pool, String(res.locals.userId), String(req.params.id));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ cancelled: result.cancelled });
  });

  router.post("/messenger/ai/tools/message-rule", requireAuth, async (req, res) => {
    if (req.body?.confirmed !== true) {
      res.status(400).json({ error: "لازم تأكد إنشاء القاعدة الأول." });
      return;
    }
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const action = req.body?.action === "reply" ? "reply" : req.body?.action === "ring" ? "ring" : "";
    const result = await createAiMessageRule(
      pool,
      String(res.locals.userId),
      typeof req.body?.conversationId === "string" ? req.body.conversationId : "",
      action as "ring" | "reply",
      typeof req.body?.replyText === "string" ? req.body.replyText : null,
      req.body?.repeat === true,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ id: result.id });
  });

  router.get("/messenger/ai/rules", requireAuth, async (_req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await listAiMessageRules(pool, String(res.locals.userId));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ rules: result.rules });
  });

  router.delete("/messenger/ai/rules/:id", requireAuth, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await deleteAiMessageRule(pool, String(res.locals.userId), String(req.params.id));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ deleted: result.deleted });
  });

  // Persistent Oscar AI chat storage. The schema is checked at runtime so
  // deployments remain safe until migration 0018 is explicitly applied.
  router.get("/messenger/ai/chat", requireAuth, async (_req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const result = await getOscarAiChat(pool, String(res.locals.userId));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ conversation: result.conversation, messages: result.messages });
  });

  router.get("/messenger/ai/chat/search", requireAuth, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
    if (query.length < 2) {
      res.status(400).json({ error: "اكتب حرفين على الأقل للبحث." });
      return;
    }
    const result = await searchOscarAiChatMessages(pool, String(res.locals.userId), query);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ results: result.results });
  });

  router.patch("/messenger/ai/chat/preferences", requireAuth, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const mode = req.body?.responseMode;
    if (mode !== "auto" && mode !== "text" && mode !== "voice") {
      res.status(400).json({ error: "اختيار طريقة الرد غير صالح." });
      return;
    }
    const result = await updateOscarAiChatResponseMode(pool, String(res.locals.userId), mode);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ responseMode: result.responseMode });
  });

  router.post("/messenger/ai/chat/messages", requireAuth, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const rawContent = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const inputType = req.body?.inputType === "voice" ? "voice" : "text";
    const forcedMode = /(?:رد|جاوب|كلمنى|كلمني)\s*(?:عليا\s*)?(?:بصوت|صوتى|صوتي)/i.test(rawContent)
      ? "voice"
      : /(?:اكتب|رد|جاوب)\s*(?:عليا\s*)?(?:كتابة|كتابي|بنص|نص)/i.test(rawContent)
        ? "text"
        : null;
    const content = rawContent
      .replace(/(?:رد|جاوب|كلمنى|كلمني)\s*(?:عليا\s*)?(?:بصوت|صوتى|صوتي)/ig, "")
      .replace(/(?:اكتب|رد|جاوب)\s*(?:عليا\s*)?(?:كتابة|كتابي|بنص|نص)/ig, "")
      .trim();
    const userId = String(res.locals.userId);
    const current = await getOscarAiChatHistory(pool, userId);
    if (!current.ok) {
      res.status(current.status).json({ error: current.error });
      return;
    }
    const responseType =
      req.body?.responseType === "voice" || req.body?.responseType === "text"
        ? req.body.responseType
        : forcedMode ?? (inputType === "voice" ? "voice" : current.responseMode === "voice" ? "voice" : "text");
    const limited = reserveTurn(userId, turnUsage);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const result = await createOscarAiChatMessage(pool, userId, content, inputType, responseType);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const history = await getOscarAiChatHistory(pool, userId);
    if (!history.ok) {
      res.status(history.status).json({ error: history.error });
      return;
    }
    const generated = await respondTurn(apiKey(), history.contents, {}, fetcher, false);
    if (!generated.ok) {
      res.status(generated.status).json({ error: generated.error });
      return;
    }
    if (!generated.reply.trim() || generated.functionCalls.length) {
      res.status(502).json({ error: "Oscar AI لم يرجع ردًا نصيًا صالحًا لهذه المحادثة." });
      return;
    }
    const saved = await saveOscarAiAssistantMessage(
      pool, userId, result.conversationId, generated.reply, responseType,
    );
    if (!saved.ok) {
      res.status(saved.status).json({ error: saved.error });
      return;
    }
    if (responseType === "voice") {
      const speechLimit = reserveTurn(userId, turnUsage, Date.now(), TURN_DAILY_LIMIT);
      if (speechLimit) {
        res.status(speechLimit.status).json({ error: speechLimit.error });
        return;
      }
      const speech = await synthesizeGeminiSpeech(apiKey(), generated.reply, "female", fetcher);
      if (!speech.ok) {
        res.status(speech.status).json({ error: speech.error });
        return;
      }
      res.status(201).json({
        conversationId: result.conversationId,
        message: result.message,
        reply: saved.message,
        responseType,
        audio: speech.audio.toString("base64"),
        audioMimeType: speech.mimeType,
      });
      return;
    }
    res.status(201).json({
      conversationId: result.conversationId,
      message: result.message,
      reply: saved.message,
      responseType,
    });
  });

  router.post("/messenger/ai/chat/voice", requireAuth, parseTurnBody, async (req, res) => {
    const pool = await reminderPool();
    if (!pool) {
      res.status(503).json({ error: "تخزين Messenger غير متاح." });
      return;
    }
    const upload = parseTurnUpload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    if (!upload.ok) {
      res.status(upload.status).json({ error: upload.error });
      return;
    }
    const mimeType = baseAudioType(upload.context.mimeType);
    if (!mimeType) {
      res.status(415).json({ error: "نوع التسجيل مش مدعوم." });
      return;
    }
    const userId = String(res.locals.userId);
    const limited = reserveTurn(userId, turnUsage);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const history = await getOscarAiChatHistory(pool, userId);
    if (!history.ok) {
      res.status(history.status).json({ error: history.error });
      return;
    }
    const generated = await listenAndRespond(
      apiKey(), upload.audio, mimeType, history.contents, parseGeminiLiveOptions(upload.context), fetcher, false,
    );
    if (!generated.ok) {
      res.status(generated.status).json({ error: generated.error });
      return;
    }
    if (!generated.transcript.trim() || !generated.reply.trim() || generated.functionCalls.length) {
      res.status(502).json({ error: "لم أستطع فهم التسجيل أو تجهيز رد نصي صالح. جرّب مرة أخرى." });
      return;
    }
    const override = upload.context.responseType === "text" || upload.context.responseType === "voice"
      ? upload.context.responseType
      : null;
    const responseType = override ?? (history.responseMode === "text" ? "text" : "voice");
    const userMessage = await createOscarAiChatMessage(
      pool, userId, generated.transcript, "voice", responseType,
    );
    if (!userMessage.ok) {
      res.status(userMessage.status).json({ error: userMessage.error });
      return;
    }
    const saved = await saveOscarAiAssistantMessage(
      pool, userId, userMessage.conversationId, generated.reply, responseType,
    );
    if (!saved.ok) {
      res.status(saved.status).json({ error: saved.error });
      return;
    }
    if (responseType === "voice") {
      const speechLimit = reserveTurn(userId, turnUsage, Date.now(), TURN_DAILY_LIMIT);
      if (speechLimit) {
        res.status(speechLimit.status).json({ error: speechLimit.error });
        return;
      }
      const speech = await synthesizeGeminiSpeech(apiKey(), generated.reply, "female", fetcher);
      if (!speech.ok) {
        res.status(speech.status).json({ error: speech.error });
        return;
      }
      res.status(201).json({
        message: userMessage.message,
        reply: saved.message,
        responseType,
        audio: speech.audio.toString("base64"),
        audioMimeType: speech.mimeType,
      });
      return;
    }
    res.status(201).json({ message: userMessage.message, reply: saved.message, responseType });
  });

  router.post("/messenger/ai/live-session", requireAuth, async (req, res) => {
    const userId = String(res.locals.userId);
    const options = parseGeminiLiveOptions(req.body);
    const result = dependencies.createToken
      ? await dependencies.createToken(userId)
      : await createGeminiLiveToken(
          userId,
          dependencies.getApiKey
            ? dependencies.getApiKey()
            : process.env.GEMINI_API_KEY,
          fetch,
          undefined,
          Date.now(),
          options,
        );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      token: result.token,
      model: result.model,
      ...("setup" in result && result.setup ? { setup: result.setup } : {}),
    });
  });

  router.post("/messenger/ai/live-session/end", requireAuth, (_req, res) => {
    endGeminiLiveSession(String(res.locals.userId));
    res.status(204).end();
  });

  // Turn mode (owner's choice 2026-11-27): one request ⇒ what the user said + the reply.
  const apiKey = () => (dependencies.getApiKey ? dependencies.getApiKey() : process.env.GEMINI_API_KEY);
  const fetcher = dependencies.fetcher ?? fetch;
  // All Gemini requests, including tool follow-ups, share one per-user daily budget.
  const turnUsage: Usage = new Map();

  router.post("/messenger/ai/turn", requireAuth, parseTurnBody, async (req, res) => {
    const upload = parseTurnUpload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    if (!upload.ok) {
      res.status(upload.status).json({ error: upload.error });
      return;
    }
    const mimeType = baseAudioType(upload.context.mimeType);
    if (!mimeType) {
      res.status(415).json({ error: "نوع التسجيل مش مدعوم." });
      return;
    }
    const limited = reserveTurn(String(res.locals.userId), turnUsage);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const result = await listenAndRespond(
      apiKey(),
      upload.audio,
      mimeType,
      upload.context.history,
      parseGeminiLiveOptions(upload.context),
      fetcher,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { ok: _ok, ...reply } = result;
    res.json(reply);
  });

  router.post("/messenger/ai/tts", requireAuth, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const voice = req.body?.voice === "male" ? "male" : "female";
    if (!text || text.length > 1_200) {
      res.status(400).json({ error: "النص فاضي أو أطول من اللازم." });
      return;
    }
    const limited = reserveTurn(String(res.locals.userId), turnUsage, Date.now(), TURN_DAILY_LIMIT);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const result = await synthesizeGeminiSpeech(apiKey(), text, voice, fetcher);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader("Content-Length", String(result.audio.length));
    res.setHeader("Cache-Control", "private, no-store");
    res.send(result.audio);
  });

  router.post("/messenger/ai/call-turn", requireAuth, parseTurnBody, async (req, res) => {
    const upload = parseTurnUpload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    if (!upload.ok) {
      res.status(upload.status).json({ error: upload.error });
      return;
    }
    const mimeType = baseAudioType(upload.context.mimeType);
    if (!mimeType) {
      res.status(415).json({ error: "نوع التسجيل مش مدعوم." });
      return;
    }
    const limited = reserveTurn(String(res.locals.userId), turnUsage);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const result = await listenAndReplyForCall(apiKey(), upload.audio, mimeType, upload.context.history, fetcher);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ transcript: result.transcript, reply: result.reply });
  });

  router.post("/messenger/ai/turn/follow-up", requireAuth, async (req, res) => {
    const limited = reserveTurn(String(res.locals.userId), turnUsage, Date.now(), TURN_DAILY_LIMIT);
    if (limited) {
      res.status(limited.status).json({ error: limited.error });
      return;
    }
    const result = await respondTurn(apiKey(), req.body?.contents, parseGeminiLiveOptions(req.body), fetcher);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { ok: _ok, ...reply } = result;
    res.json(reply);
  });

  return router;
}

export default createMessengerAiRouter();
