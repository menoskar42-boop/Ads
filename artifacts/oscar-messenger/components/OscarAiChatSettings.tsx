import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@clerk/expo";
import { apiUrl } from "../lib/api";
import {
  readOscarAiChatResponseMode,
  writeOscarAiChatResponseMode,
  type OscarAiChatResponseMode,
} from "../lib/oscar-ai-preferences";
import { colors } from "../lib/theme";

const OPTIONS: { value: OscarAiChatResponseMode; label: string; hint: string }[] = [
  { value: "auto", label: "تلقائي", hint: "النص يرد بنص، والصوت يرد بصوت" },
  { value: "text", label: "نص دائمًا", hint: "كل ردود Oscar AI تكون مكتوبة" },
  { value: "voice", label: "صوت دائمًا", hint: "كل ردود Oscar AI تكون صوتية" },
];

export function OscarAiChatSettings() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const [mode, setMode] = useState<OscarAiChatResponseMode>(readOscarAiChatResponseMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let active = true;
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const response = await fetch(apiUrl("/api/messenger/ai/chat"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return;
        const data = await response.json();
        const serverMode = data?.conversation?.responseMode;
        if (active && (serverMode === "auto" || serverMode === "text" || serverMode === "voice")) {
          setMode(serverMode);
          writeOscarAiChatResponseMode(serverMode);
        }
      } catch {
        // Local preference remains available if the chat schema has not been applied.
      }
    })();
    return () => { active = false; };
  }, [getToken, isLoaded, isSignedIn]);

  const choose = async (value: OscarAiChatResponseMode) => {
    const previous = mode;
    setMode(value);
    writeOscarAiChatResponseMode(value);
    setSaving(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("انتهت جلسة الدخول.");
      const response = await fetch(apiUrl("/api/messenger/ai/chat/preferences"), {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ responseMode: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "تعذر حفظ الإعداد.");
      if (data.responseMode !== value) throw new Error("لم يتم تأكيد حفظ الإعداد على السيرفر.");
    } catch (e) {
      setMode(previous);
      writeOscarAiChatResponseMode(previous);
      setError(e instanceof Error ? e.message : "تعذر حفظ الإعداد.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>طريقة رد Oscar AI في المحادثة</Text>
      <Text style={styles.hint}>الإعداد محفوظ على حسابك ويتزامن بين أجهزتك. تقدر تغيّر طريقة الرد لرسالة واحدة من داخل المحادثة.</Text>
      {OPTIONS.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="radio"
          accessibilityState={{ checked: mode === option.value }}
          disabled={saving}
          onPress={() => void choose(option.value)}
          style={[styles.option, mode === option.value && styles.selected, saving && styles.disabled]}
        >
          <View style={styles.copy}>
            <Text style={styles.label}>{option.label}</Text>
            <Text style={styles.description}>{option.hint}</Text>
          </View>
          <View style={[styles.radio, mode === option.value && styles.radioSelected]}>
            {mode === option.value ? <View style={styles.dot} /> : null}
          </View>
        </Pressable>
      ))}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  heading: { color: colors.text, fontSize: 16, fontWeight: "800", textAlign: "right" },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 19, textAlign: "right" },
  option: { minHeight: 58, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  selected: { borderColor: colors.blue, backgroundColor: colors.surfaceRaised },
  disabled: { opacity: 0.6 },
  copy: { flex: 1, gap: 3 },
  label: { color: colors.text, fontSize: 14, fontWeight: "700", textAlign: "right" },
  description: { color: colors.muted, fontSize: 11, textAlign: "right" },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
  radioSelected: { borderColor: colors.blue },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.blue },
  error: { color: colors.red, fontSize: 12, textAlign: "right" },
});
