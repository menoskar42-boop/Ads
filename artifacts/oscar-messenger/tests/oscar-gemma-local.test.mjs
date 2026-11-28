import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Gemma local preview is opt-in and uses the official LiteRT-LM browser runtime", () => {
  const component = read("../components/OscarGemmaLocalSettings.tsx");
  assert.match(component, /https:\/\/huggingface\.co\/litert-community\/gemma-4-E2B-it-litert-lm\/resolve\/main\/gemma-4-E2B-it-web\.litertlm/);
  assert.doesNotMatch(component, /MODEL_SIZE_BYTES|method: "HEAD"|public\/models/);
  assert.match(component, /دون تخزينه على خوادم Oscar أو قواعد بياناته/);
  assert.match(component, /gemma-4-E2B-it-web\.litertlm/);
  assert.match(component, /window\.open\(MODEL_URI/);
  assert.match(component, /Hugging Face/);
  assert.match(component, /2\.01 جيجابايت/);
  assert.match(component, /cdn\.jsdelivr\.net\/npm\/@litert-lm\/core/);
  assert.match(component, /new Function\("url", "return import\(url\)"\)/);
  assert.match(component, /navigator as Navigator/);
  assert.match(component, /gpu\.requestAdapter\(\)/);
  assert.match(component, /onPress=\{\(\) => void start\(\)\}/);
});

test("Oscar static hosting streams large Gemma model files and supports resumable byte ranges", () => {
  const server = read("../server/serve.js");
  assert.match(server, /\.litertlm.*application\/octet-stream/);
  assert.match(server, /fs\.createReadStream\(filePath\)/);
  assert.match(server, /accept-ranges.*bytes/);
  assert.match(server, /content-range/);
  assert.match(server, /method === ['"]HEAD['"]/);
  assert.doesNotMatch(server, /res\.end\(fs\.readFileSync\(filePath\)\)/);
});

test("local Gemma test sends prompts only to the on-device conversation, not Oscar API", () => {
  const component = read("../components/OscarGemmaLocalSettings.tsx");
  assert.match(component, /conversation\.sendMessageStreaming\(text\)/);
  assert.doesNotMatch(component, /\/api\/messenger\/ai/);
  assert.doesNotMatch(component, /GEMINI_API_KEY|generativelanguage\.googleapis\.com/);
  assert.match(component, /لا نرسل أسئلتك إلى خادم Oscar أو Gemini/);
});

test("Gemma local preview is exposed only on web and does not replace Gemini call paths", () => {
  const settings = read("../app/settings.tsx");
  assert.match(settings, /Platform\.OS === "web" && <OscarGemmaLocalSettings \/>/);
  const callAssistant = read("../components/useOscarCallAssistant.ts");
  assert.match(callAssistant, /\/api\/messenger\/ai\/call-turn/);
  assert.match(callAssistant, /\/api\/messenger\/ai\/tts/);
});
