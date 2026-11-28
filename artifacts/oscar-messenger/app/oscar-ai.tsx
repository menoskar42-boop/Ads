import { useAuth } from "@clerk/expo";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Screen } from "../components/Screen";
import { apiUrl } from "../lib/api";
import { colors } from "../lib/theme";

type ChatMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: string };
type ChatData = { conversation: { id: string; responseMode: "auto" | "text" | "voice" }; messages: ChatMessage[] };

export default function OscarAiChatScreen() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const [chat, setChat] = useState<ChatData | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<FlatList<ChatMessage>>(null);

  const request = useCallback(async (method: "GET" | "POST", body?: unknown) => {
    const token = await getToken();
    if (!token) throw new Error("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.");
    const response = await fetch(apiUrl("/api/messenger/ai/chat" + (method === "POST" ? "/messages" : "")), {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "تعذر الاتصال بـ Oscar AI.");
    return data;
  }, [getToken]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request("GET") as ChatData;
      setChat(data);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحميل المحادثة.");
    } finally { setLoading(false); }
  }, [request]);

  useEffect(() => { if (isLoaded && isSignedIn) void load(); }, [isLoaded, isSignedIn, load]);

  const send = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setDraft("");
    setSending(true);
    setError("");
    try {
      const data = await request("POST", { content, inputType: "text" });
      setChat((current) => current ? { ...current, messages: [...current.messages, data.message, data.reply] } : current);
      requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
    } catch (e) {
      setDraft(content);
      setError(e instanceof Error ? e.message : "تعذر إرسال الرسالة.");
      await load();
    } finally { setSending(false); }
  };

  return (
    <Screen>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.back}><Ionicons name="arrow-back" size={23} color={colors.text} /></Pressable>
        <View style={styles.avatar}><Ionicons name="sparkles" size={22} color="#fff" /></View>
        <View style={styles.headerText}><Text style={styles.title}>Oscar AI</Text><Text style={styles.subtitle}>مساعدك الشخصي</Text></View>
      </View>
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.blue} /></View> : (
        <FlatList
          ref={list}
          style={styles.list}
          contentContainerStyle={styles.messages}
          data={chat?.messages ?? []}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={<View style={styles.welcome}><Ionicons name="sparkles" size={30} color={colors.blue} /><Text style={styles.welcomeTitle}>أهلاً بيك، أنا Oscar</Text><Text style={styles.welcomeText}>اكتب سؤالك أو ابعتلي اللي محتاج مساعدة فيه.</Text></View>}
          renderItem={({ item }) => <View style={[styles.bubble, item.role === "user" ? styles.userBubble : styles.aiBubble]}><Text style={styles.messageText}>{item.content}</Text></View>}
        />
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.composer}>
          <TextInput value={draft} onChangeText={setDraft} placeholder="اكتب رسالة لـ Oscar..." placeholderTextColor={colors.muted} multiline maxLength={8000} style={styles.input} textAlign="right" />
          <Pressable disabled={!draft.trim() || sending} onPress={() => void send()} style={[styles.send, (!draft.trim() || sending) && styles.disabled]}>
            {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={19} color="#fff" />}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 11 },
  back: { padding: 5 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  headerText: { flex: 1 },
  title: { color: colors.text, fontSize: 17, fontWeight: "700", textAlign: "right" },
  subtitle: { color: colors.muted, fontSize: 12, textAlign: "right", marginTop: 2 },
  list: { flex: 1 },
  messages: { padding: 14, gap: 10, flexGrow: 1, justifyContent: "flex-end" },
  bubble: { maxWidth: "86%", borderRadius: 17, paddingHorizontal: 14, paddingVertical: 10 },
  userBubble: { alignSelf: "flex-start", backgroundColor: colors.blue },
  aiBubble: { alignSelf: "flex-end", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  messageText: { color: colors.text, fontSize: 15, lineHeight: 23, textAlign: "right" },
  welcome: { alignItems: "center", justifyContent: "center", padding: 30, gap: 10 },
  welcomeTitle: { color: colors.text, fontSize: 20, fontWeight: "700" },
  welcomeText: { color: colors.muted, fontSize: 14, textAlign: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 9, padding: 12, borderTopWidth: 1, borderTopColor: colors.border },
  input: { flex: 1, maxHeight: 120, minHeight: 44, borderRadius: 22, paddingHorizontal: 15, paddingVertical: 10, color: colors.text, backgroundColor: colors.surface, fontSize: 15 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.45 },
  error: { color: colors.danger, paddingHorizontal: 14, paddingVertical: 6, textAlign: "right" },
});
