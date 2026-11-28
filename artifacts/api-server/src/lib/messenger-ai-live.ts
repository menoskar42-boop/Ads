// The model can be changed from the GEMINI_LIVE_MODEL env var without a code change.
export const GEMINI_LIVE_MODEL =
  process.env.GEMINI_LIVE_MODEL?.trim() || "gemini-3.8-live";
export const GEMINI_LIVE_SESSION_MINUTES = 5;
// Owner-configured per-user daily cap in minutes. Deliberately fixed so old Replit env values cannot override it.
export const GEMINI_LIVE_DAILY_MINUTES = 1000000;

type DailyUsage = { day: string; minutes: number; openSessionAt?: number };
type UsageLedger = Map<string, DailyUsage>;

export type GeminiLiveOptions = {
  voice?: "female" | "male";
  /** How «ابعت رسالة لفلان» is sent: the user's own recorded voice, or text written by Gemini. */
  messageMode?: "voice" | "text";
  location?: { lat: number; lng: number } | null;
  /** Google Search grounding; defaults to GEMINI_LIVE_SEARCH (on unless "off"). */
  search?: boolean;
};

// Gemini Live prebuilt voices: Kore (female, default) · Charon (male).
const LIVE_VOICES = { female: "Kore", male: "Charon" } as const;
const BASE_INSTRUCTION =
  "أنت Oscar AI، مساعد بالعامية المصرية. ردودك قصيرة وواضحة. لا تحفظ أو تطلب حفظ المحادثة.";

/** The Live session setup, built once on the server and used by both the token and the client. */
export function buildGeminiLiveSetup(options: GeminiLiveOptions = {}) {
  const voiceName = LIVE_VOICES[options.voice === "male" ? "male" : "female"];
  const location = options.location;
  const where = location
    ? ` المستخدم موجود تقريباً عند خط عرض ${location.lat.toFixed(2)} وخط طول ${location.lng.toFixed(2)}. ` +
      "استخدم ده لأسئلة الطقس والأماكن القريبة والمواعيد من غير ما تسأله عن مكانه، وماتقولوش الإحداثيات."
    : "";
  const today = new Date().toLocaleString("ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "full",
    timeStyle: "short",
  });
  const isoNow = new Date().toISOString();
  const searchEnabled =
    options.search ?? process.env.GEMINI_LIVE_SEARCH !== "off";
  const messageTools = [
    {
      name: "search_messages",
      description: "يبحث في الرسائل الحديثة داخل محادثات المستخدم فقط، ويمكن تقييده باسم جهة اتصال.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: { type: "STRING", description: "الكلمات أو المعلومة المطلوب البحث عنها" },
          contact_name: { type: "STRING", description: "اسم جهة الاتصال اختياريًا" },
        },
        required: ["query"],
      },
    },
    {
      name: "read_recent_messages",
      description: "يعرض آخر الرسائل في محادثة جهة اتصال يحددها المستخدم.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم جهة الاتصال" },
          limit: { type: "INTEGER", description: "عدد الرسائل من 1 إلى 10" },
        },
        required: ["contact_name"],
      },
    },
    {
      name: "reply_to_message",
      description: "يرد على رسالة محددة داخل محادثة بعد عرض الرسالة والرد وطلب موافقة المستخدم.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم جهة الاتصال" },
          message_id: { type: "STRING", description: "معرّف الرسالة التي سيتم الرد عليها من نتائج البحث" },
          text: { type: "STRING", description: "نص الرد" },
        },
        required: ["contact_name", "message_id", "text"],
      },
    },
    {
      name: "read_group_messages",
      description: "يعرض أحدث الرسائل في مجموعة ينتمي إليها المستخدم، مع أسماء المرسلين.",
      parameters: {
        type: "OBJECT",
        properties: {
          group_name: { type: "STRING", description: "اسم المجموعة كما يعرفها المستخدم" },
          limit: { type: "INTEGER", description: "عدد الرسائل من 1 إلى 10" },
        },
        required: ["group_name"],
      },
    },
    {
      name: "search_group_messages",
      description: "يبحث في الرسائل الحديثة داخل مجموعات المستخدم فقط.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: { type: "STRING", description: "الكلمة أو العبارة المطلوبة" },
          group_name: { type: "STRING", description: "اسم المجموعة اختياريًا" },
        },
        required: ["query"],
      },
    },
    {
      name: "send_group_message",
      description: "يرسل رسالة نصية إلى مجموعة في Oscar Messenger بعد موافقة المستخدم.",
      parameters: {
        type: "OBJECT",
        properties: {
          group_name: { type: "STRING", description: "اسم المجموعة" },
          text: { type: "STRING", description: "نص الرسالة" },
        },
        required: ["group_name", "text"],
      },
    },
    {
      name: "set_message_rule",
      description: "ينشئ قاعدة على رسائل واردة من جهة اتصال: تنبيه للمستخدم أو رد تلقائي، بعد موافقته الصريحة.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم جهة الاتصال" },
          action: { type: "STRING", enum: ["ring", "reply"], description: "ring للتنبيه أو reply للرد التلقائي" },
          reply_text: { type: "STRING", description: "نص الرد التلقائي عند اختيار reply" },
          repeat: { type: "BOOLEAN", description: "هل تتكرر القاعدة؟ الافتراضي false لمرة واحدة" },
        },
        required: ["contact_name", "action"],
      },
    },
    {
      name: "list_message_rules",
      description: "يعرض قواعد الرسائل الواردة التي أنشأها المستخدم.",
      parameters: { type: "OBJECT", properties: {} },
    },
    {
      name: "delete_message_rule",
      description: "يحذف قاعدة رسائل يملكها المستخدم بعد تحديدها من القائمة.",
      parameters: {
        type: "OBJECT",
        properties: { rule_id: { type: "STRING", description: "معرّف القاعدة من القائمة" } },
        required: ["rule_id"],
      },
    },
    {
      name: "set_reminder",
      description: "ينشئ تذكيرًا شخصيًا للمستخدم في موعد محدد بعد عرض النص والموعد وطلب موافقته.",
      parameters: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING", description: "نص التذكير، حتى 300 حرف" },
          dueAt: { type: "STRING", description: "موعد ISO 8601 مع إزاحة توقيت القاهرة" },
        },
        required: ["text", "dueAt"],
      },
    },
    {
      name: "list_reminders",
      description: "يعرض تذكيرات المستخدم القادمة أو التي تم إرسالها مؤخرًا.",
      parameters: { type: "OBJECT", properties: {} },
    },
    {
      name: "cancel_reminder",
      description: "يلغي تذكيرًا شخصيًا للمستخدم باستخدام معرّفه بعد تحديده من قائمته.",
      parameters: {
        type: "OBJECT",
        properties: { reminder_id: { type: "STRING", description: "معرّف التذكير من قائمة تذكيرات المستخدم" } },
        required: ["reminder_id"],
      },
    },
    {
      name: "send_message",
      description: "يبعت رسالة نصية لجهة اتصال فى Oscar Messenger بعد موافقة المستخدم.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم الشخص زى ما المستخدم قاله" },
          text: { type: "STRING", description: "نص الرسالة بالظبط" },
        },
        required: ["contact_name", "text"],
      },
    },
    {
      name: "record_voice_message",
      description: "يسجّل رسالة بصوت المستخدم نفسه ويرسلها لجهة اتصال بعد موافقته.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم الشخص زى ما المستخدم قاله" },
        },
        required: ["contact_name"],
      },
    },
    {
      name: "start_messenger_call",
      description: "يبدأ مكالمة صوتية داخل Oscar Messenger مع جهة اتصال بعد موافقة المستخدم.",
      parameters: {
        type: "OBJECT",
        properties: {
          contact_name: { type: "STRING", description: "اسم الشخص زى ما المستخدم قاله" },
        },
        required: ["contact_name"],
      },
    },
  ];
  const messageRule =
    " تقدر تبحث عن الرسائل الحديثة بأداة search_messages، أو تقرأ آخر رسائل شخص بأداة read_recent_messages. البحث متاح فقط داخل محادثات المستخدم التي يملك صلاحية الوصول إليها، ويشمل آخر 50 رسالة من أحدث 20 محادثة كحد أقصى؛ وضّح هذا النطاق ولا تدّعِ البحث في الأرشيف الكامل. استخدم reply_to_message للرد على رسالة محددة من نتائج البحث، ولا تستخدمه قبل التأكد من أن الرسالة موجودة وغير محذوفة. اعرض نص الرسالة الأصلية والرد المقترح واطلب موافقة صريحة قبل الإرسال. " +
    " تقدر كمان تقرأ أو تبحث في مجموعات المستخدم بأدوات read_group_messages وsearch_group_messages، أو ترسل للمجموعة بأداة send_group_message بعد عرض النص وطلب موافقة صريحة. لا تفترض عضوية المستخدم في مجموعة غير ظاهرة في النتائج. " +
    " لإنشاء تذكير استخدم set_reminder، وحوّل الوقت النسبي إلى توقيت القاهرة Africa/Cairo اعتمادًا على تاريخ ووقت القاهرة في بداية الجلسة. كرر نص التذكير والموعد بوضوح، ولا تنشئه قبل موافقة صريحة. استخدم list_reminders لعرض القائمة وcancel_reminder للإلغاء فقط بعد تحديد التذكير الصحيح. " +
    " لو المستخدم طلب تنبيهًا أو ردًا عند وصول رسالة من شخص، استخدم set_message_rule. اعرض اسم الشخص ونوع الإجراء ونص الرد إن وجد، واستأذن قبل إنشاء القاعدة. الافتراضي مرة واحدة خلال 24 ساعة، والتكرار فقط لو المستخدم طلبه بوضوح. قواعد الرد التلقائي لا ترد على رسائل Oscar AI، ولا تكرر الرد أكثر من مرة كل 10 دقائق. استخدم list_message_rules وdelete_message_rule لإدارة القواعد. " +
    " لما المستخدم يطلب يرسل رسالة لشخص، اختار send_message أو record_voice_message حسب طلبه. ولما يطلب مكالمة صوتية داخل Oscar Messenger استخدم start_messenger_call. التطبيق هيطلب موافقته الصريحة قبل الإرسال أو بدء التسجيل أو المكالمة. مكالمات الأداة صوتية داخل Messenger وليست اتصالًا هاتفيًا برقم خارجي.";
  const scheduleTool = {
    name: "schedule_message",
    description:
      "يجدول رسالة نصية تتبعت لجهة اتصال فى Oscar Messenger فى ميعاد معيّن.",
    parameters: {
      type: "OBJECT",
      properties: {
        contact_name: {
          type: "STRING",
          description: "اسم الشخص زى ما المستخدم قاله",
        },
        text: { type: "STRING", description: "نص الرسالة بالظبط" },
        send_at: {
          type: "STRING",
          description:
            "ميعاد الإرسال ISO 8601 بتوقيت القاهرة مع الإزاحة، مثلاً 2026-11-27T19:00:00+02:00",
        },
      },
      required: ["contact_name", "text", "send_at"],
    },
  };
  const scheduleRule =
    ` لو المستخدم طلب رسالة تتبعت فى ميعاد (بكره الساعة ٧ مثلاً): احسب الميعاد من الوقت الحالى (UTC ${isoNow})،` +
    " اقراله النص والميعاد بالكلام واستنى موافقته الصريحة، وبعدين ندّه schedule_message. الجدولة دايماً رسالة مكتوبة.";
  return {
    model: `models/${GEMINI_LIVE_MODEL}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
    systemInstruction: {
      parts: [
        {
          text:
            `${BASE_INSTRUCTION} النهارده ${today} بتوقيت القاهرة.${where}` +
            (searchEnabled
              ? " لأى معلومة بتتغيّر (الطقس، الأخبار، الأسعار) دوّر بـGoogle Search قبل ما ترد."
              : "") +
            messageRule +
            scheduleRule +
            " لو الأداة رجعت خطأ أو أكتر من اسم، قوله واسأله يختار.",
        },
      ],
    },
    inputAudioTranscription: {},
    tools: [
      ...(searchEnabled ? [{ googleSearch: {} }] : []),
      { functionDeclarations: [...messageTools, scheduleTool] },
    ],
  };
}

export function parseGeminiLiveOptions(body: unknown): GeminiLiveOptions {
  const input =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const voice = input.voice === "male" ? "male" : "female";
  const messageMode = input.messageMode === "text" ? "text" : "voice";
  const raw =
    input.location && typeof input.location === "object"
      ? (input.location as Record<string, unknown>)
      : null;
  const lat = Number(raw?.lat);
  const lng = Number(raw?.lng);
  const location =
    raw &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
      ? { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 }
      : null;
  return { voice, location, messageMode };
}

export type GeminiLiveTokenResult =
  | {
      ok: true;
      token: string;
      model: string;
      setup: ReturnType<typeof buildGeminiLiveSetup>;
    }
  | { ok: false; status: 429 | 503; error: string };

export async function createGeminiLiveToken(
  userId: string,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
  ledger: UsageLedger = defaultLedger,
  now = Date.now(),
  options: GeminiLiveOptions = {},
  dailyLimit = GEMINI_LIVE_DAILY_MINUTES,
): Promise<GeminiLiveTokenResult> {
  if (!apiKey?.trim()) {
    return { ok: false, status: 503, error: "Oscar AI مش متاح" };
  }

  const day = new Date(now).toISOString().slice(0, 10);
  const usage = ledger.get(userId);
  const minutes = usage?.day === day ? usage.minutes : 0;
  if (minutes + GEMINI_LIVE_SESSION_MINUTES > dailyLimit) {
    return {
      ok: false,
      status: 429,
      error: "استهلكت وقت Oscar AI المتاح لليوم.",
    };
  }
  ledger.set(userId, {
    day,
    minutes: minutes + GEMINI_LIVE_SESSION_MINUTES,
    openSessionAt: now,
  });
  const setup = buildGeminiLiveSetup(options);

  try {
    const response = await fetcher(
      "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          uses: 1,
          expireTime: new Date(
            now + GEMINI_LIVE_SESSION_MINUTES * 60_000,
          ).toISOString(),
          newSessionExpireTime: new Date(now + 60_000).toISOString(),
          bidiGenerateContentSetup: setup,
        }),
      },
    );
    if (!response.ok) {
      ledger.set(userId, { day, minutes });
      return { ok: false, status: 503, error: "Oscar AI مش متاح" };
    }
    const payload = (await response.json()) as { name?: unknown };
    if (typeof payload.name !== "string" || !payload.name) {
      ledger.set(userId, { day, minutes });
      return { ok: false, status: 503, error: "Oscar AI مش متاح" };
    }
    return { ok: true, token: payload.name, model: GEMINI_LIVE_MODEL, setup };
  } catch {
    ledger.set(userId, { day, minutes });
    return { ok: false, status: 503, error: "Oscar AI مش متاح" };
  }
}

const defaultLedger: UsageLedger = new Map();

/**
 * A token reserves a whole session up front. When the session ends early (closed after a
 * few seconds, no speech, connection error) the unused minutes go back, so failed tries
 * do not use up the day. At least one minute is always counted.
 */
export function endGeminiLiveSession(
  userId: string,
  ledger: UsageLedger = defaultLedger,
  now = Date.now(),
): { refundedMinutes: number } {
  const usage = ledger.get(userId);
  if (!usage || usage.openSessionAt === undefined)
    return { refundedMinutes: 0 };
  const usedMinutes = Math.min(
    GEMINI_LIVE_SESSION_MINUTES,
    Math.max(1, Math.ceil((now - usage.openSessionAt) / 60_000)),
  );
  const refundedMinutes = GEMINI_LIVE_SESSION_MINUTES - usedMinutes;
  ledger.set(userId, {
    day: usage.day,
    minutes: Math.max(0, usage.minutes - refundedMinutes),
  });
  return { refundedMinutes };
}
