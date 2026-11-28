import { useAuth } from "@clerk/expo";
import * as Crypto from "expo-crypto";
import { fetch as expoFetch } from "expo/fetch";
import { File, Paths } from "expo-file-system";
import { useAudioPlayer } from "expo-audio";
import { VoiceMessageModal } from "../components/VoiceMessageModal";
import { WebVoiceMessageModal } from "../components/WebVoiceMessageModal";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Screen } from "../components/Screen";
import { apiUrl } from "../lib/api";
import { colors } from "../lib/theme";

type ChatMessage = { id: string; role: "user" | "assistant"; content: string; inputType?: "text" | "voice"; responseType?: "text" | "voice" | null; createdAt: string };
type ChatData = { conversation: { id: string; responseMode: "auto" | "text" | "voice" }; messages: ChatMessage[] };

export default function OscarAiChatScreen() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const [chat, setChat] = useState<ChatData | null>(null);
  const [draft, setDraft] = useState("");
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState<ChatMessage[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [voiceVisible, setVoiceVisible] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceOverride, setVoiceOverride] = useState<"auto" | "text" | "voice">("auto");
  const [audioBusyId, setAudioBusyId] = useState("");
  const audioPlayer = useAudioPlayer(null);
  const list = useRef<FlatList<ChatMessage>>(null);
  const replyAudioFile = useRef<File | null>(null);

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

  useEffect(() => {
    const query = searchText.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setSearchError("");
      setSearching(false);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const token = await getToken();
        if (!token) throw new Error("انتهت جلسة الدخول.");
        const response = await fetch(
          apiUrl(`/api/messenger/ai/chat/search?query=${encodeURIComponent(query)}`),
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(typeof data.error === "string" ? data.error : "تعذر البحث في محادثة Oscar AI.");
        }
        if (active) setSearchResults(Array.isArray(data.results) ? data.results : []);
      } catch (e) {
        if (active) setSearchError(e instanceof Error ? e.message : "تعذر البحث.");
      } finally {
        if (active) setSearching(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchText, getToken]);

  useEffect(() => () => {
    audioPlayer.pause();
    replyAudioFile.current?.delete();
  }, [audioPlayer]);

  const playAudioBytes = async (bytes: Uint8Array, mimeType: string) => {
    if (Platform.OS === "web") {
      const audioBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(audioBuffer).set(bytes);
      const uri = URL.createObjectURL(new Blob([audioBuffer], { type: mimeType }));
      const audio = new Audio(uri);
      audio.onended = () => URL.revokeObjectURL(uri);
      await audio.play();
      return;
    }
    replyAudioFile.current?.delete();
    const extension = mimeType.includes("wav") ? "wav" : "audio";
    const file = new File(Paths.cache, `oscar-ai-reply-${Crypto.randomUUID()}.${extension}`);
    await file.write(bytes);
    replyAudioFile.current = file;
    audioPlayer.replace({ uri: file.uri });
    audioPlayer.play();
  };

  const playReplyAudio = async (base64: string, mimeType: string) => {
    await playAudioBytes(
      Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)),
      mimeType,
    );
  };

  const replayMessage = async (message: ChatMessage) => {
    if (audioBusyId) return;
    setAudioBusyId(message.id);
    try {
      const token = await getToken();
      if (!token) throw new Error("انتهت جلسة الدخول.");
      const response = await expoFetch(apiUrl("/api/messenger/ai/tts"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: message.content, voice: "female" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.error === "string" ? data.error : "تعذر إنشاء الصوت.");
      }
      await playAudioBytes(new Uint8Array(await response.arrayBuffer()), response.headers.get("content-type") || "audio/wav");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تشغيل الرد الصوتي.");
    } finally {
      setAudioBusyId("");
    }
  };

  const sendVoice = async (uri: string, _durationMs: number, contentType: "audio/mp4" | "audio/webm") => {
    setVoiceBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.");
      const file = Platform.OS === "web"
        ? await expoFetch(uri).then((r) => { if (!r.ok) throw new Error("تعذر قراءة التسجيل."); return r.blob(); })
        : new File(uri);
      const audioBytes = new Uint8Array(await file.arrayBuffer());
      if (!audioBytes.length || audioBytes.length > 3 * 1024 * 1024) throw new Error("التسجيل أكبر من الحد المسموح.");
      const meta = new TextEncoder().encode(JSON.stringify({ mimeType: contentType, responseType: voiceOverride === "auto" ? undefined : voiceOverride }));
      const framed = new Uint8Array(4 + meta.length + audioBytes.length);
      new DataView(framed.buffer).setUint32(0, meta.length, false);
      framed.set(meta, 4);
      framed.set(audioBytes, 4 + meta.length);
      // Use the browser's native fetch for binary Web uploads. Expo's fetch
      // adapter can reject a Uint8Array request body in the web runtime.
      const uploadFetch = Platform.OS === "web" ? fetch : expoFetch;
      const response = await uploadFetch(apiUrl("/api/messenger/ai/chat/voice"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
        body: framed,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "تعذر إرسال التسجيل.");
      setChat((current) => current ? { ...current, messages: [...current.messages, data.message, data.reply] } : current);
      if (data.audio && data.audioMimeType) await playReplyAudio(data.audio, data.audioMimeType);
      requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
    } finally {
      setVoiceBusy(false);
    }
  };

  const send = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setDraft("");
    setSending(true);
    setError("");
    try {
      const data = await request("POST", { content, inputType: "text", responseType: voiceOverride === "auto" ? undefined : voiceOverride });
      setChat((current) => current ? { ...current, messages: [...current.messages, data.message, data.reply] } : current);
      if (data.audio && data.audioMimeType) await playReplyAudio(data.audio, data.audioMimeType);
      requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
    } catch (e) {
      const failureMessage = e instanceof Error ? e.message : "تعذر إرسال الرسالة.";
      setDraft(content);
      await load();
      // load() clears errors after a successful history refresh, so surface the
      // send failure only after refreshing the persisted user message.
      setError(failureMessage);
    } finally { setSending(false); }
  };

  return (
    <Screen>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.back}><Ionicons name="arrow-back" size={23} color={colors.text} /></Pressable>
        <View style={styles.avatar}><Ionicons name="sparkles" size={22} color="#fff" /></View>
        <View style={styles.headerText}><Text style={styles.title}>Oscar AI</Text><Text style={styles.subtitle}>مساعدك الشخصي</Text></View>
      </View>
      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          accessibilityLabel="ابحث في محادثة Oscar AI"
          value={searchText}
          onChangeText={setSearchText}
          placeholder="ابحث في محادثتك مع Oscar..."
          placeholderTextColor={colors.muted}
          style={styles.searchInput}
          textAlign="right"
          returnKeyType="search"
        />
        {!!searchText && (
          <Pressable accessibilityRole="button" accessibilityLabel="مسح البحث" onPress={() => setSearchText("")}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {searchText.trim().length >= 2 && (
        <View style={styles.searchStatus}>
          {searching ? <ActivityIndicator size="small" color={colors.blue} /> : null}
          {!!searchError && <Text style={styles.error}>{searchError}</Text>}
          {!searching && !searchError && searchResults.length === 0 ? <Text style={styles.searchHint}>لا توجد نتائج مطابقة.</Text> : null}
          {!searching && searchResults.length > 0 ? <Text style={styles.searchHint}>نتائج البحث: {searchResults.length}</Text> : null}
        </View>
      )}
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.blue} /></View> : (
        <FlatList
          ref={list}
          style={styles.list}
          contentContainerStyle={styles.messages}
          data={searchText.trim().length >= 2 ? searchResults : chat?.messages ?? []}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={<View style={styles.welcome}><Ionicons name="sparkles" size={30} color={colors.blue} /><Text style={styles.welcomeTitle}>أهلاً بيك، أنا Oscar</Text><Text style={styles.welcomeText}>اكتب سؤالك أو ابعتلي اللي محتاج مساعدة فيه.</Text></View>}
          renderItem={({ item }) => <View style={[styles.bubble, item.role === "user" ? styles.userBubble : styles.aiBubble]}><Text style={styles.messageText}>{item.content}</Text>{item.role === "assistant" && item.responseType === "voice" ? <Pressable accessibilityRole="button" onPress={() => void replayMessage(item)} style={styles.replay}>{audioBusyId === item.id ? <ActivityIndicator size="small" color={colors.blue} /> : <Ionicons name="volume-high" size={17} color={colors.blue} />}<Text style={styles.voiceLabel}>تشغيل الرد الصوتي</Text></Pressable> : null}</View>}
        />
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.composer}>
          <Pressable accessibilityRole="button" accessibilityLabel="تغيير طريقة رد هذه الرسالة" onPress={() => setVoiceOverride((mode) => mode === "auto" ? "text" : mode === "text" ? "voice" : "auto")} style={styles.modeButton}>
            <Text style={styles.modeText}>{voiceOverride === "auto" ? "تلقائي" : voiceOverride === "text" ? "نص" : "صوت"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="تسجيل رسالة صوتية" onPress={() => setVoiceVisible(true)} style={styles.mic}>
            <Ionicons name="mic" size={21} color={colors.blue} />
          </Pressable>
          <TextInput value={draft} onChangeText={setDraft} placeholder="اكتب رسالة لـ Oscar..." placeholderTextColor={colors.muted} multiline maxLength={8000} style={styles.input} textAlign="right" />
          <Pressable disabled={!draft.trim() || sending} onPress={() => void send()} style={[styles.send, (!draft.trim() || sending) && styles.disabled]}>
            {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={19} color="#fff" />}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
      {Platform.OS === "web" ? (
        <WebVoiceMessageModal visible={voiceVisible} busy={voiceBusy} maxDurationMs={120_000} maxBytes={3 * 1024 * 1024} onClose={() => setVoiceVisible(false)} onSend={sendVoice} />
      ) : (
        <VoiceMessageModal visible={voiceVisible} busy={voiceBusy} onClose={() => setVoiceVisible(false)} onSend={sendVoice} />
      )}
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
  searchBox: { minHeight: 44, flexDirection: "row-reverse", alignItems: "center", gap: 9, marginHorizontal: 14, marginTop: 10, marginBottom: 4, paddingHorizontal: 12, borderRadius: 13, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchInput: { flex: 1, minHeight: 42, color: colors.text, fontSize: 13 },
  searchStatus: { minHeight: 22, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8, paddingHorizontal: 16 },
  searchHint: { color: colors.muted, fontSize: 11, textAlign: "right" },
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
  modeButton: { minWidth: 48, height: 44, paddingHorizontal: 8, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  modeText: { color: colors.blue, fontSize: 11, fontWeight: "700" },
  mic: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  voiceLabel: { color: colors.blue, fontSize: 11, textAlign: "right" },
  replay: { flexDirection: "row-reverse", alignItems: "center", gap: 6, marginTop: 7 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.45 },
  error: { color: colors.red, paddingHorizontal: 14, paddingVertical: 6, textAlign: "right" },
});
