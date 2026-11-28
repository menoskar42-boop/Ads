import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const webVoiceModule = await import("../lib/web-voice.ts");
const {
  baseMessengerAudioContentType,
  chooseWebAudioMimeType,
  webMicrophoneErrorMessage,
  webAudioPlaybackError,
  webAudioPlaybackRequestOptions,
} = webVoiceModule.default ?? webVoiceModule;

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const composer = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/components/MessageComposer.tsx"),
  "utf8",
);
const modal = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/components/WebVoiceMessageModal.tsx"),
  "utf8",
);
const chat = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/app/chat/[conversationId].tsx"),
  "utf8",
);
const bubble = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/components/MessageBubble.tsx"),
  "utf8",
);
const oscarAi = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/app/oscar-ai.tsx"),
  "utf8",
);
const inbox = readFileSync(
  path.join(repoRoot, "artifacts/oscar-messenger/app/index.tsx"),
  "utf8",
);
const aiRoute = readFileSync(
  path.join(repoRoot, "artifacts/api-server/src/routes/messenger-ai.ts"),
  "utf8",
);
const aiChatStore = readFileSync(
  path.join(repoRoot, "artifacts/api-server/src/lib/messenger-ai-chat.ts"),
  "utf8",
);
const globalSearchRoute = readFileSync(
  path.join(repoRoot, "artifacts/api-server/src/routes/messenger-tools.ts"),
  "utf8",
);

test("web recording selects only supported webm or mp4 formats", () => {
  assert.equal(
    chooseWebAudioMimeType((mime) => mime === "audio/webm;codecs=opus"),
    "audio/webm;codecs=opus",
  );
  assert.equal(
    chooseWebAudioMimeType((mime) => mime === "audio/mp4"),
    "audio/mp4",
  );
  assert.equal(chooseWebAudioMimeType(() => false), null);
  assert.equal(chooseWebAudioMimeType(undefined), null);
  assert.equal(
    baseMessengerAudioContentType("audio/webm;codecs=opus"),
    "audio/webm",
  );
  assert.equal(baseMessengerAudioContentType("audio/ogg"), null);
});

test("composer exposes web recording only when supported and keeps native recording separate", () => {
  assert.match(composer, /Platform\.OS !== "web" \|\| webVoiceSupported/);
  assert.match(composer, /testID=\{Platform\.OS === "web" \? "web-voice-message-open" : "voice-message-open"\}/);
  assert.match(composer, /Platform\.OS === "web" && !webVoiceSupported/);
  assert.match(composer, /المتصفح لا يدعم تسجيل الصوت/);
  assert.match(composer, /Platform\.OS !== "web"/);
});

test("web recorder requests the microphone on tap and handles denial, cancel, limits, and upload errors", () => {
  assert.match(modal, /navigator\.mediaDevices\?\.getUserMedia/);
  assert.match(modal, /testID="web-voice-record"/);
  assert.match(modal, /NotAllowedError/);
  assert.match(modal, /testID="web-voice-cancel"/);
  assert.match(modal, /testID="web-voice-stop"/);
  assert.match(modal, /blob\.size > maxBytes/);
  assert.match(modal, /await onSend\(recordingUrl, durationMs, recordingContentType\)/);
  assert.match(modal, /تعذر إرسال التسجيل/);
  assert.match(modal, /navigator\.permissions\?\.query/);
  assert.match(modal, /name: "microphone"/);
});

test("Oscar AI messages appear in the existing inbox-wide message search", () => {
  assert.match(inbox, /accessibilityLabel="البحث في الرسائل"/);
  assert.match(inbox, /searchMessengerMessages\(\{ query: searchText\.trim\(\) \}\)/);
  assert.match(inbox, /if \(result\.conversationId === "oscar-ai"\)/);
  assert.match(inbox, /router\.push\("\/oscar-ai"\)/);
  assert.match(globalSearchRoute, /router\.get\("\/messenger\/search"/);
  assert.match(globalSearchRoute, /searchOscarAiChatMessages\(pool, userId, query\)/);
  assert.match(globalSearchRoute, /peerName: "Oscar AI"/);
  assert.match(globalSearchRoute, /conversationId: "oscar-ai"/);
  assert.match(aiChatStore, /FROM messenger_ai_messages m[\s\S]*WHERE c\.user_id = \$1 AND m\.content ILIKE/);
  assert.match(globalSearchRoute, /\[\.\.\.regularResults, \.\.\.aiResults\]/);
  assert.doesNotMatch(oscarAi, /ابحث في محادثة Oscar AI|chat\/search/);
});

test("Oscar AI send failures remain visible after refreshing the saved user message", () => {
  const sendBlock = oscarAi.slice(oscarAi.indexOf("const send = async"), oscarAi.indexOf("return (", oscarAi.indexOf("const send = async")));
  assert.match(sendBlock, /await load\(\);[\s\S]*setError\(failureMessage\)/);
  assert.match(oscarAi, /setError\(e instanceof Error \? e\.message : "تعذر تحميل المحادثة\."/);
});

test("Oscar AI is displayed as the first pinned contact-style inbox row", () => {
  assert.match(inbox, /accessibilityLabel="افتح محادثة Oscar AI المثبتة"/);
  assert.match(inbox, /<Text numberOfLines=\{1\} style=\{styles\.peerName\}>📌 Oscar AI<\/Text>/);
  assert.match(inbox, /oscarAvatar:/);
  assert.ok(inbox.indexOf("افتح محادثة Oscar AI المثبتة") < inbox.indexOf("renderItem={({ item })"));
  assert.doesNotMatch(inbox, /accessibilityLabel="افتح محادثة Oscar AI"\s+onPress=\{\(\) => router\.push\("\/oscar-ai"\)\}\s+style=\{\(\{ pressed \}\) => \(\{/);
});

test("Oscar AI web voice uploads use native fetch for the framed binary request body", () => {
  assert.match(oscarAi, /const uploadFetch = Platform\.OS === "web" \? fetch : expoFetch/);
  assert.match(oscarAi, /await uploadFetch\(apiUrl\("\/api\/messenger\/ai\/chat\/voice"\)/);
  assert.match(oscarAi, /"Content-Type": "application\/octet-stream"/);
  assert.match(oscarAi, /body: framed/);
});

test("microphone permission errors choose useful Arabic instructions", () => {
  const androidInstructions = webMicrophoneErrorMessage(
    "NotAllowedError",
    "denied",
    "Mozilla/5.0 Chrome/130.0 Android",
  );
  assert.match(androidInstructions, /القفل جنب العنوان/);
  assert.match(androidInstructions, /إعدادات الموبايل ← التطبيقات ← Chrome/);

  assert.equal(
    webMicrophoneErrorMessage(
      "NotAllowedError",
      "prompt",
      "Mozilla/5.0 Chrome/130.0 Android",
    ),
    "لم يُسمح باستخدام الميكروفون. اسمح للمتصفح بالتسجيل ثم حاول مرة أخرى.",
  );

  const safariInstructions = webMicrophoneErrorMessage(
    "SecurityError",
    "unsupported",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Safari/604.1",
  );
  assert.match(safariInstructions, /الإعدادات ← Safari ← الميكروفون ← اسأل أو سماح/);
  const standaloneInstructions = webMicrophoneErrorMessage(
    "NotAllowedError",
    "denied",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15",
  );
  assert.match(standaloneInstructions, /الإعدادات ← Safari ← الميكروفون ← اسأل أو سماح/);
  assert.equal(
    webMicrophoneErrorMessage("NotFoundError", "unsupported", "Chrome Android"),
    "مفيش ميكروفون متوصّل بالجهاز ده",
  );
});

test("web recording reuses the authenticated audio upload and bubble playback path", () => {
  assert.match(chat, /<WebVoiceMessageModal/);
  assert.match(chat, /\/audio-messages\?durationMs=\$\{durationMs\}/);
  assert.match(chat, /"Content-Type": contentType/);
  assert.match(chat, /body: file/);
  assert.match(chat, /headers: \{ Authorization: `Bearer \$\{token\}` \}/);
  assert.match(chat, /const blob = await response\.blob\(\)/);
  assert.match(chat, /new Audio\(objectUrl\)/);
  assert.match(chat, /audioPlayer\.replace\(\{\s*uri: apiUrl\(message\.audioUrl\),\s*headers: \{ Authorization: `Bearer \$\{token\}` \}/);
  assert.match(chat, /audioPlayer\.play\(\)/);
  assert.match(bubble, /testID=\{`voice-message-play-\$\{message\.id\}`\}/);
});

test("web playback falls back to cookie credentials when no Clerk token is available", () => {
  const cookieRequest = webAudioPlaybackRequestOptions(null);
  assert.equal(cookieRequest.credentials, "include");
  assert.equal("Authorization" in (cookieRequest.headers ?? {}), false);

  const bearerRequest = webAudioPlaybackRequestOptions("fresh-token");
  assert.equal(bearerRequest.credentials, "include");
  assert.equal(bearerRequest.headers?.Authorization, "Bearer fresh-token");
  assert.equal(
    webAudioPlaybackError(401),
    "انتهت جلسة الدخول. سجّل الدخول مرة أخرى.",
  );
  assert.equal(
    webAudioPlaybackError(503, "الخدمة غير متاحة مؤقتاً"),
    "الخدمة غير متاحة مؤقتاً",
  );
  assert.equal(
    webAudioPlaybackError(403),
    "تعذر فتح الرسالة الصوتية.",
  );
});
