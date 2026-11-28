import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { apiUrl } from "../lib/api";
import { colors } from "../lib/theme";

type Reminder = { id: string; text: string; due_at: string; status: string };
type Rule = {
  id: string;
  contact_name: string;
  action: "ring" | "reply";
  reply_text: string | null;
  repeat: boolean;
  expires_at: string | null;
};

export function OscarAiManagementSettings({
  getToken,
}: {
  getToken: () => Promise<string | null>;
}) {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [error, setError] = useState("");
  const [migrationNeeded, setMigrationNeeded] = useState(false);
  const [busyId, setBusyId] = useState("");

  const refresh = async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const headers = { Authorization: `Bearer ${token}` };
      const [remindersResponse, rulesResponse] = await Promise.all([
        fetch(apiUrl("/api/messenger/ai/reminders"), { headers }),
        fetch(apiUrl("/api/messenger/ai/rules"), { headers }),
      ]);
      const remindersPayload = await remindersResponse.json().catch(() => ({}));
      const rulesPayload = await rulesResponse.json().catch(() => ({}));
      const needsMigration = remindersResponse.status === 503 || rulesResponse.status === 503;
      setMigrationNeeded(needsMigration);
      if (remindersResponse.ok) setReminders(Array.isArray(remindersPayload.reminders) ? remindersPayload.reminders : []);
      else if (remindersResponse.status !== 503) setError(remindersPayload.error || "تعذر تحميل التذكيرات.");
      if (rulesResponse.ok) setRules(Array.isArray(rulesPayload.rules) ? rulesPayload.rules : []);
      else if (rulesResponse.status !== 503) setError(rulesPayload.error || "تعذر تحميل القواعد.");
    } catch {
      setError("تعذر الاتصال لإحضار تذكيرات وقواعد Oscar AI.");
    }
  };

  useEffect(() => {
    void refresh();
  }, [getToken]);

  const cancelReminder = async (id: string) => {
    setBusyId(id);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("انتهت جلسة الدخول.");
      const response = await fetch(apiUrl(`/api/messenger/ai/reminders/${encodeURIComponent(id)}/cancel`), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "تعذر إلغاء التذكير.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إلغاء التذكير.");
    } finally {
      setBusyId("");
    }
  };

  const deleteRule = async (id: string) => {
    setBusyId(id);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("انتهت جلسة الدخول.");
      const response = await fetch(apiUrl(`/api/messenger/ai/rules/${encodeURIComponent(id)}`), {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "تعذر حذف القاعدة.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حذف القاعدة.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <View style={{ gap: 12, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
      <Text style={{ color: colors.text, fontWeight: "800", fontSize: 16, textAlign: "right" }}>إدارة Oscar AI</Text>
      {migrationNeeded && (
        <Text style={{ color: colors.red, fontSize: 12, lineHeight: 20, textAlign: "right" }}>
          التذكيرات وقواعد الرسائل تحتاج تحديث قاعدة البيانات (Migration 0017). لم يتم تطبيقه على قاعدة البيانات الحية.
        </Text>
      )}
      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 19, textAlign: "right" }}>
        لو المتصفح أو الموبايل مقفول، يصل إشعار عادي بصوت الإشعارات. الرنين المتكرر وصوت أوسكار يحتاجان أن يكون التطبيق مفتوحًا.
      </Text>
      <Text style={{ color: colors.text, fontWeight: "800", textAlign: "right" }}>التذكيرات</Text>
      {reminders.length ? reminders.map((item) => (
        <View key={item.id} style={{ flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingVertical: 7, borderTopWidth: 1, borderColor: colors.border }}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: colors.text, textAlign: "right" }}>{item.text}</Text>
            <Text style={{ color: colors.muted, fontSize: 11, textAlign: "right" }}>
              {new Date(item.due_at).toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" })} · {item.status === "pending" ? "قادم" : "تم الإرسال"}
            </Text>
          </View>
          {item.status === "pending" && (
            <Pressable disabled={busyId === item.id} onPress={() => void cancelReminder(item.id)} style={{ padding: 8 }}>
              <Text style={{ color: colors.red, fontWeight: "700" }}>{busyId === item.id ? "..." : "إلغاء"}</Text>
            </Pressable>
          )}
        </View>
      )) : <Text style={{ color: colors.muted, fontSize: 12, textAlign: "right" }}>لا توجد تذكيرات محفوظة.</Text>}
      <Text style={{ color: colors.text, fontWeight: "800", textAlign: "right", marginTop: 4 }}>قواعد الرسائل الواردة</Text>
      {rules.length ? rules.map((item) => (
        <View key={item.id} style={{ flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingVertical: 7, borderTopWidth: 1, borderColor: colors.border }}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: colors.text, textAlign: "right" }}>{item.contact_name}</Text>
            <Text style={{ color: colors.muted, fontSize: 11, textAlign: "right" }}>
              {item.action === "ring" ? "تنبيه عند وصول رسالة" : `رد تلقائي: ${item.reply_text || ""}`} · {item.repeat ? "متكرر" : "مرة واحدة"}
            </Text>
          </View>
          <Pressable disabled={busyId === item.id} onPress={() => void deleteRule(item.id)} style={{ padding: 8 }}>
            <Text style={{ color: colors.red, fontWeight: "700" }}>{busyId === item.id ? "..." : "حذف"}</Text>
          </Pressable>
        </View>
      )) : <Text style={{ color: colors.muted, fontSize: 12, textAlign: "right" }}>لا توجد قواعد محفوظة.</Text>}
      {!!error && <Text accessibilityRole="alert" style={{ color: colors.red, fontSize: 12, textAlign: "right" }}>{error}</Text>}
    </View>
  );
}
