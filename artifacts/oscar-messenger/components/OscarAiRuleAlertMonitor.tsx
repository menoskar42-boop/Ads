import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { colors } from "../lib/theme";

type RuleAlert = { title: string; body: string; tag: string };

export function OscarAiRuleAlertMonitor() {
  const [alert, setAlert] = useState<RuleAlert | null>(null);
  const contextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type !== "OSCAR_AI_PUSH_EVENT" || !data.payload || typeof data.payload !== "object") return;
      const payload = data.payload as Partial<RuleAlert>;
      if (typeof payload.title !== "string" || !payload.title.startsWith("📞 رسالة من")) return;
      setAlert({
        title: payload.title,
        body: typeof payload.body === "string" ? payload.body : "رسالة جديدة",
        tag: typeof payload.tag === "string" ? payload.tag : "",
      });
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (!alert) return;
    let cancelled = false;
    const speak = () => {
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(`${alert.title}. ${alert.body}`);
          utterance.lang = "ar-EG";
          window.speechSynthesis.speak(utterance);
        }
      } catch {
        // Keep the visible alert if browser speech is unavailable.
      }
    };
    speak();
    const ring = () => {
      if (cancelled) return;
      try {
        const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return;
        const context = contextRef.current ?? new Context();
        contextRef.current = context;
        void context.resume().then(() => {
          if (cancelled || context.state !== "running") return;
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.frequency.value = 880;
          gain.gain.value = 0.045;
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.start();
          oscillator.stop(context.currentTime + 0.2);
          oscillator.onended = () => {
            oscillator.disconnect();
            gain.disconnect();
          };
        }).catch(() => undefined);
      } catch {
        // Audio playback may require a prior gesture.
      }
    };
    ring();
    const timer = setInterval(ring, 1_600);
    return () => {
      cancelled = true;
      clearInterval(timer);
      try { window.speechSynthesis?.cancel(); } catch { /* no speech to stop */ }
    };
  }, [alert]);

  return (
    <Modal visible={!!alert} transparent animationType="fade" onRequestClose={() => setAlert(null)}>
      <View style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: "#000000B8" }}>
        <View style={{ width: "100%", maxWidth: 440, alignSelf: "center", padding: 22, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 16 }}>
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: "800", textAlign: "right" }}>{alert?.title}</Text>
          <Text style={{ color: colors.text, fontSize: 16, lineHeight: 27, textAlign: "right" }}>{alert?.body}</Text>
          <Pressable onPress={() => setAlert(null)} accessibilityRole="button" style={{ minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.blue }}>
            <Text style={{ color: "#FFFFFF", fontWeight: "800" }}>تمام</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
