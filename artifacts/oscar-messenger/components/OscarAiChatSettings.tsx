import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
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
  const [mode, setMode] = useState<OscarAiChatResponseMode>(readOscarAiChatResponseMode);

  const choose = (value: OscarAiChatResponseMode) => {
    setMode(value);
    writeOscarAiChatResponseMode(value);
  };

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>طريقة رد Oscar AI في المحادثة</Text>
      <Text style={styles.hint}>تقدر كمان تطلب تغيير طريقة الرد لرسالة واحدة من داخل المحادثة.</Text>
      {OPTIONS.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="radio"
          accessibilityState={{ checked: mode === option.value }}
          onPress={() => choose(option.value)}
          style={[styles.option, mode === option.value && styles.selected]}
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
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  heading: { color: colors.text, fontSize: 16, fontWeight: "800", textAlign: "right" },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 19, textAlign: "right" },
  option: { minHeight: 58, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  selected: { borderColor: colors.blue, backgroundColor: colors.surfaceRaised },
  copy: { flex: 1, gap: 3 },
  label: { color: colors.text, fontSize: 14, fontWeight: "700", textAlign: "right" },
  description: { color: colors.muted, fontSize: 11, textAlign: "right" },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
  radioSelected: { borderColor: colors.blue },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.blue },
});
