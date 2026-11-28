import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { apiUrl } from "../lib/api";
import { colors } from "../lib/theme";

type DueReminder = { id: string; text: string; due_at: string; status: string };
const SEEN_KEY = "messenger.oscar-ai.reminders-seen.v1";

function readSeen(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const values = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(values) ? values.filter((value) => typeof value === "string") : []);
  } catch {
    return new Set();
  }
}

export function OscarAiReminderMonitor({
  getToken,
}: {
  getToken: () => Promise<string | null>;
}) {
  const [active, setActive] = useState<DueReminder | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const audioContext = useRef<AudioContext | null>(null);
  const ringTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadDueReminders = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const response = await fetch(apiUrl("/api/messenger/ai/reminders"), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => ({}));
      const seen = readSeen();
      const now = Date.now();
      const due = (Array.isArray(payload.reminders) ? payload.reminders : [])
        .filter((item: DueReminder) =>
          item.status === "sent" &&
          Date.parse(item.due_at) <= now &&
          !seen.has(item.id),
        )
        .sort((a: DueReminder, b: DueReminder) => Date.parse(a.due_at) - Date.parse(b.due_at));
      if (due.length) setActive((current) => current ?? due[0]);
    } catch {
      // The reminder push remains available when the app cannot poll.
    }
  }, [getToken]);

  useEffect(() => {
    void loadDueReminders();
    const timer = setInterval(() => void loadDueReminders(), 60_000);
    return () => clearInterval(timer);
  }, [loadDueReminders, refreshKey]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const speak = () => {
      try {
        if ("speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined") {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(active.text);
          utterance.lang = "ar-EG";
          window.speechSynthesis.speak(utterance);
        }
      } catch {
        // The visible reminder remains available if speech is blocked.
      }
    };
    speak();

    const ring = () => {
      if (cancelled) return;
      try {
        const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return;
        const context = audioContext.current ?? new Context();
        audioContext.current = context;
        void context.resume().then(() => {
          if (cancelled || context.state !== "running") return;
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.frequency.value = 880;
          gain.gain.value = 0.045;
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.start();
          oscillator.stop(context.currentTime + 0.22);
          oscillator.onended = () => {
            oscillator.disconnect();
            gain.disconnect();
          };
        }).catch(() => undefined);
      } catch {
        // Browsers may require a prior user gesture before audio can play.
      }
    };
    ring();
    ringTimer.current = setInterval(ring, 1_600);
    return () => {
      cancelled = true;
      if (ringTimer.current) clearInterval(ringTimer.current);
      ringTimer.current = null;
      try { window.speechSynthesis?.cancel(); } catch { /* no active speech */ }
    };
  }, [active]);

  const acknowledge = () => {
    if (!active) return;
    const seen = readSeen();
    seen.add(active.id);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200))); } catch { /* optional local marker */ }
    setActive(null);
    setRefreshKey((value) => value + 1);
  };

  return (
    <Modal visible={!!active} transparent animationType="fade" onRequestClose={acknowledge}>
      <View style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: "#000000B8" }}>
        <View style={{ width: "100%", maxWidth: 440, alignSelf: "center", padding: 22, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 16 }}>
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: "800", textAlign: "right" }}>⏰ تذكير من Oscar AI</Text>
          <Text style={{ color: colors.text, fontSize: 17, lineHeight: 28, textAlign: "right" }}>{active?.text}</Text>
          <Pressable onPress={acknowledge} accessibilityRole="button" style={{ minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.blue }}>
            <Text style={{ color: "#FFFFFF", fontWeight: "800" }}>تمام</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
