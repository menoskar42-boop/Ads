import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { colors } from "../lib/theme";

const MODEL_URI = "/oscar-messenger/models/gemma-4-E2B-it-web.litertlm";
const MODEL_SIZE_BYTES = 2_008_432_640;
const RUNTIME_URL = "https://cdn.jsdelivr.net/npm/@litert-lm/core/+esm";

type GemmaChunk = { content?: Array<{ type?: string; text?: string }> };
type GemmaConversation = {
  sendMessageStreaming: (prompt: string) => AsyncIterable<GemmaChunk>;
};
type GemmaEngine = {
  createConversation: (config?: unknown) => Promise<GemmaConversation>;
  delete?: () => void | Promise<void>;
};
type GemmaRuntime = {
  Engine: {
    create: (settings: {
      model: string;
      mainExecutorSettings?: { maxNumTokens: number };
    }) => Promise<GemmaEngine>;
  };
};

async function checkWebGpu(): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  const gpu = (navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<unknown> };
  }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function loadRuntime(): Promise<GemmaRuntime> {
  // Runtime is loaded only after the user explicitly starts the local model.
  // Avoid bundling the preview SDK into the app's normal startup path.
  const dynamicImport = new Function("url", "return import(url)") as
    (url: string) => Promise<GemmaRuntime>;
  return dynamicImport(RUNTIME_URL);
}

export function OscarGemmaLocalSettings() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const engineRef = useRef<GemmaEngine | null>(null);
  const conversationRef = useRef<GemmaConversation | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (Platform.OS === "web") {
      void checkWebGpu().then((value) => {
        if (mountedRef.current) setSupported(value);
      });
    } else {
      setSupported(false);
    }
    return () => {
      mountedRef.current = false;
      const engine = engineRef.current;
      engineRef.current = null;
      conversationRef.current = null;
      if (engine?.delete) void Promise.resolve(engine.delete()).catch(() => undefined);
    };
  }, []);

  const start = async () => {
    if (loading || ready || supported !== true) return;
    setLoading(true);
    setError("");
    try {
      const modelResponse = await fetch(MODEL_URI, { method: "HEAD", cache: "no-store" });
      if (!modelResponse.ok) {
        throw new Error("ملف Gemma غير موجود على استضافة Oscar حتى الآن. يجب رفعه إلى مجلد public/models أولًا.");
      }
      const actualSize = Number(modelResponse.headers.get("content-length") || 0);
      if (actualSize && actualSize !== MODEL_SIZE_BYTES) {
        throw new Error("حجم ملف Gemma على الاستضافة غير مطابق للنسخة المطلوبة. أعد رفع الملف الصحيح.");
      }
      const runtime = await loadRuntime();
      const engine = await runtime.Engine.create({
        model: MODEL_URI,
        mainExecutorSettings: { maxNumTokens: 2048 },
      });
      if (!mountedRef.current) {
        if (engine.delete) await engine.delete();
        return;
      }
      engineRef.current = engine;
      conversationRef.current = await engine.createConversation({
        preface: {
          messages: [{
            role: "system",
            content: "أنت أوسكار، مساعد مختصر وعملي، تحدث بالعامية المصرية الواضحة. لا تدّع تنفيذ أي إجراء لم تنفذه.",
          }],
        },
        sessionConfig: { maxOutputTokens: 256 },
      });
      setReady(true);
    } catch (cause) {
      setError(cause instanceof Error
        ? cause.message.slice(0, 240)
        : "تعذر تشغيل Gemma على هذا الجهاز.");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const send = async () => {
    const text = prompt.trim();
    const conversation = conversationRef.current;
    if (!text || !conversation || loading) return;
    setPrompt("");
    setLoading(true);
    setError("");
    setAnswer("");
    try {
      let result = "";
      for await (const chunk of conversation.sendMessageStreaming(text)) {
        for (const item of chunk.content ?? []) {
          if (item.type === "text" && typeof item.text === "string") {
            result += item.text;
            if (mountedRef.current) setAnswer(result);
          }
        }
      }
      if (!result.trim()) throw new Error("Gemma لم تُرجع ردًا نصيًا.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.slice(0, 240) : "تعذر الحصول على رد محلي.");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  if (Platform.OS !== "web") return null;

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>Gemma محليًا على الجهاز، تجربة أولية</Text>
      <Text style={styles.description}>
        النموذج يعمل على جهازك من خلال WebGPU، ولا نرسل أسئلتك إلى خادم Oscar أو Gemini في هذه التجربة.
        يتم تنزيل ملف النموذج من استضافة Oscar إلى جهازك، وليس إلى قواعد بيانات Oscar. حجم ملف الويب حوالي 2.01 جيجابايت، ويحتاج مساحة وبيانات كافية. إصدار الويب الحالي يدعم المحادثة النصية فقط.
      </Text>
      <Text style={styles.description}>
        <Text
          accessibilityRole="link"
          onPress={() => {
            if (typeof window !== "undefined") window.open(MODEL_URI, "_blank", "noopener,noreferrer");
          }}
          style={styles.modelLink}
        >
          رابط تحميل Gemma المباشر من استضافة Oscar (حوالي 2.01 جيجابايت)
        </Text>
      </Text>
      {supported === null ? (
        <Text style={styles.status}>جارٍ فحص دعم WebGPU…</Text>
      ) : !supported ? (
        <Text style={styles.error}>هذا المتصفح أو الجهاز لا يوفر WebGPU حاليًا. لن يبدأ أي تنزيل.</Text>
      ) : ready ? (
        <>
          <Text style={styles.ready}>Gemma جاهزة، الاستدلال يتم محليًا على الجهاز.</Text>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="اكتب رسالة لتجربة Gemma"
            placeholderTextColor={colors.muted}
            multiline
            editable={!loading}
            style={styles.input}
            textAlign="right"
          />
          <Pressable
            accessibilityRole="button"
            disabled={loading || !prompt.trim()}
            onPress={() => void send()}
            style={[styles.button, (loading || !prompt.trim()) && styles.disabled]}
          >
            <Text style={styles.buttonText}>إرسال إلى Gemma المحلية</Text>
          </Pressable>
          {!!answer && <Text selectable style={styles.answer}>{answer}</Text>}
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={loading || supported !== true}
          onPress={() => void start()}
          style={[styles.button, (loading || supported !== true) && styles.disabled]}
        >
          {loading
            ? <ActivityIndicator color="#FFFFFF" />
            : <Text style={styles.buttonText}>تنزيل وتشغيل Gemma على هذا الجهاز</Text>}
        </Pressable>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.footnote}>
        النموذج التجريبي: Gemma 4 E2B عبر LiteRT-LM Web Preview. لا يغيّر هذا الاختبار إعدادات Gemini أو المكالمات.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 10,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  heading: { color: colors.text, fontSize: 16, fontWeight: "800", textAlign: "right" },
  description: { color: colors.muted, fontSize: 12, lineHeight: 20, textAlign: "right" },
  status: { color: colors.muted, fontSize: 12, textAlign: "right" },
  modelLink: { color: colors.blue, textDecorationLine: "underline", fontWeight: "700" },
  ready: { color: "#059669", fontSize: 12, fontWeight: "700", textAlign: "right" },
  input: {
    minHeight: 72,
    maxHeight: 140,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 10,
    color: colors.text,
    textAlignVertical: "top",
  },
  button: {
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    backgroundColor: colors.blue,
  },
  buttonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  disabled: { opacity: 0.55 },
  answer: {
    color: colors.text,
    backgroundColor: colors.surfaceRaised,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    lineHeight: 22,
    textAlign: "right",
  },
  error: { color: colors.red, fontSize: 12, lineHeight: 18, textAlign: "right" },
  footnote: { color: colors.muted, fontSize: 10, lineHeight: 16, textAlign: "right" },
});
