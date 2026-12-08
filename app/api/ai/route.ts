import type { ImageAspect, ProviderKind, ProviderProfile } from "@/lib/types";
import { getCloudflareAiBinding, type WorkersAiBinding } from "@/lib/cfEnv";
import { sanitizePromptForFlowPolicy } from "@/lib/policyGuard";
import { buildWavDataUrlFromPcmBase64, parsePcmRateFromMime } from "@/lib/audioUtils";
import {
  buildCandidateChain,
  classifyAndRankModels,
  CLOUDFLARE_CREATIVE_TEXT_MODELS,
  CLOUDFLARE_FAST_TEXT_MODELS,
  GEMINI_CREATIVE_TEXT_MODELS,
  GEMINI_FAST_TEXT_MODELS,
  CLOUDFLARE_FREE_TEXT_MODELS,
  extractWorkersAiText,
  isAuthFailure,
  isImagenModel,
  openAiImageSizeForModel,
  parseCloudflareRestCredentials,
  shouldSwitchModel,
  type DiscoveredModels,
  type RawProviderModel,
} from "@/lib/modelRouter";

export const maxDuration = 300;

type Body = {
  profile: ProviderProfile;
  key?: string;
  op: "test" | "discover" | "text" | "image" | "tts";
  system?: string;
  prompt?: string;
  aspectRatio?: ImageAspect;
  referenceImages?: string[];
  temperature?: number;
  creativeMode?: boolean;
  ttsVoice?: string;
  ttsStyle?: string;
  ttsModel?: string;
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const joinUrl = (base: string, tail: string) => base.replace(/\/+$/, "") + tail;

const DEFAULT_FALLBACK_TEXT: Record<ProviderKind, string[]> = {
  GeminiWebExtension: [],
  FlowWebExtension: [],
  CloudflareAI: CLOUDFLARE_FREE_TEXT_MODELS,
  Gemini: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
  OpenAI: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
  Anthropic: ["claude-sonnet-4-5", "claude-haiku-4-5"],
  OpenAICompatible: [],
};

const DEFAULT_FALLBACK_IMAGE: Record<ProviderKind, string[]> = {
  GeminiWebExtension: [],
  FlowWebExtension: [],
  CloudflareAI: [],
  Gemini: ["gemini-nano-banana-2.1", "gemini-3.1-flash-lite-image", "gemini-3-pro-image"],
  OpenAI: ["gpt-image-1", "gpt-image-1-mini", "dall-e-3", "dall-e-2"],
  Anthropic: [],
  OpenAICompatible: [],
};

class HttpErr extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function parseErr(status: number, statusText: string, raw: string): HttpErr {
  try {
    const j = JSON.parse(raw);
    const e = j?.error;
    const cfErr = Array.isArray(j?.errors) ? j.errors[0]?.message : undefined;
    const msg =
      (typeof e === "string" ? e : e?.message) ||
      cfErr ||
      j?.message ||
      raw.slice(0, 260) ||
      statusText;
    return new HttpErr(status, msg);
  } catch {
    return new HttpErr(status, raw.slice(0, 260) || statusText);
  }
}

function toWorkersAiHttpErr(err: unknown): HttpErr {
  if (err instanceof HttpErr) return err;
  const msg = err instanceof Error ? err.message : String(err || "Workers AI error");
  if (/401|unauthorized|authentication|invalid.*token/i.test(msg)) return new HttpErr(401, msg);
  if (/429|quota|rate.?limit|daily free allocation|neurons|capacity|3040/i.test(msg)) return new HttpErr(429, msg);
  if (/403|workers paid|forbidden|partner|terms/i.test(msg)) return new HttpErr(403, msg);
  if (/404|not found|no such model/i.test(msg)) return new HttpErr(404, msg);
  if (/400|invalid|schema|multipart|5006/i.test(msg)) return new HttpErr(400, msg);
  return new HttpErr(502, msg);
}

async function fetchJson(url: string, init: RequestInit, timeoutSecs: number) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(15, timeoutSecs) * 1000) });
  const raw = await res.text();
  if (!res.ok) throw parseErr(res.status, res.statusText, raw);
  return { status: res.status, json: raw ? JSON.parse(raw) : {} };
}

function envKeyFor(p: ProviderProfile, op: Body["op"]): string | undefined {
  if (p.kind === "CloudflareAI") return process?.env?.CLOUDFLARE_API_TOKEN || undefined;
  if (p.kind === "Gemini") {
    return op === "image"
      ? process?.env?.GEMINI_IMAGE_API_KEY || process?.env?.GEMINI_API_KEY || undefined
      : process?.env?.GEMINI_API_KEY || undefined;
  }
  if (p.kind === "OpenAI") return process?.env?.OPENAI_API_KEY || undefined;
  if (p.kind === "Anthropic") return process?.env?.ANTHROPIC_API_KEY || undefined;
  return undefined;
}

function dataUrlToInlinePart(dataUrl: string) {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return null;
  return { inlineData: { mimeType: m[1], data: m[2] } };
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function shortReason(err: HttpErr): string {
  if (err.status === 429 || /quota|rate.?limit|resource.?exhausted/i.test(err.message)) {
    return "limit/kuota";
  }
  if (err.status === 404) return "tidak tersedia";
  if (err.status === 503 || err.status === 500) return "server sibuk";
  return err.message.slice(0, 72);
}

async function fetchProviderModels(
  p: ProviderProfile,
  key?: string,
  aiBinding?: WorkersAiBinding | null,
): Promise<DiscoveredModels> {
  const rawModels: RawProviderModel[] = [];

  if (p.kind === "CloudflareAI") {
    if (aiBinding) {
      return classifyAndRankModels("CloudflareAI", CLOUDFLARE_FREE_TEXT_MODELS.map((id) => ({ id })));
    }
    const creds = parseCloudflareRestCredentials(p.baseUrl, key, process?.env);
    if (!creds) {
      throw new HttpErr(
        400,
        "Binding Cloudflare Workers AI belum aktif di server lokal ini. Jalankan lewat Cloudflare Worker (npm run dev:vinext atau deploy) tanpa API key, atau isi format ACCOUNT_ID:API_TOKEN di kolom API Key.",
      );
    }
    try {
      const { json } = await fetchJson(
        `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/models/search?task=${encodeURIComponent("Text Generation")}&per_page=100`,
        { headers: { authorization: `Bearer ${creds.apiToken}` } },
        30,
      );
      const list = Array.isArray(json?.result) ? json.result : [];
      for (const m of list) {
        const props = Array.isArray(m?.properties) ? m.properties : [];
        const isPaid = props.some(
          (pr: { property_id?: string; value?: unknown }) =>
            pr?.property_id === "require_workers_paid" && String(pr?.value) === "true",
        );
        const isDeprecated = props.some(
          (pr: { property_id?: string; value?: unknown }) =>
            pr?.property_id === "deprecated" && String(pr?.value) === "true",
        );
        if (m?.name && !isPaid && !isDeprecated) {
          rawModels.push({ id: String(m.name) });
        }
      }
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
      if (isAuthFailure(e.status, e.message)) throw e;
    }
    if (rawModels.length === 0) {
      return classifyAndRankModels("CloudflareAI", CLOUDFLARE_FREE_TEXT_MODELS.map((id) => ({ id })));
    }
    return classifyAndRankModels("CloudflareAI", rawModels);
  }

  if (p.kind === "Gemini") {
    let pageToken = "";
    for (let page = 0; page < 2; page++) {
      const qs = pageToken
        ? `/v1beta/models?pageSize=200&pageToken=${encodeURIComponent(pageToken)}`
        : "/v1beta/models?pageSize=200";
      const { json } = await fetchJson(
        joinUrl(p.baseUrl, qs),
        { headers: { "x-goog-api-key": key ?? "" } },
        30,
      );
      const list = Array.isArray(json?.models) ? json.models : [];
      for (const m of list) {
        if (m?.name) {
          rawModels.push({
            id: String(m.name),
            displayName: m.displayName ? String(m.displayName) : undefined,
            supportedGenerationMethods: Array.isArray(m.supportedGenerationMethods)
              ? m.supportedGenerationMethods.map(String)
              : undefined,
          });
        }
      }
      pageToken = typeof json?.nextPageToken === "string" ? json.nextPageToken : "";
      if (!pageToken) break;
    }
    return classifyAndRankModels("Gemini", rawModels);
  }

  if (p.kind === "Anthropic") {
    const { json } = await fetchJson(
      joinUrl(p.baseUrl, "/v1/models"),
      { headers: { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" } },
      30,
    );
    const list = Array.isArray(json?.data) ? json.data : [];
    for (const m of list) {
      if (m?.id) rawModels.push({ id: String(m.id), displayName: m.display_name ? String(m.display_name) : undefined });
    }
    return classifyAndRankModels("Anthropic", rawModels);
  }

  const headers: Record<string, string> = {};
  if (key) headers.authorization = `Bearer ${key}`;
  const { json } = await fetchJson(joinUrl(p.baseUrl, "/models"), { headers }, 30);
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  for (const m of list) {
    const id = m?.id || m?.name;
    if (id) rawModels.push({ id: String(id) });
  }
  return classifyAndRankModels(p.kind, rawModels);
}

async function runCloudflareTextOnce(
  aiBinding: WorkersAiBinding | null,
  p: ProviderProfile,
  key: string | undefined,
  model: string,
  system: string,
  prompt: string,
  temperature: number,
): Promise<string> {
  const t = Math.max(p.timeoutSecs || 180, 90);
  const input = {
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      { role: "user", content: prompt },
    ],
    max_tokens: 4096,
    temperature,
  };

  if (aiBinding) {
    try {
      const raw = await aiBinding.run(model, input);
      const text = extractWorkersAiText(raw);
      if (!text) throw new HttpErr(502, `Model ${model} mengembalikan respons teks kosong.`);
      return text;
    } catch (err) {
      throw toWorkersAiHttpErr(err);
    }
  }

  const creds = parseCloudflareRestCredentials(p.baseUrl, key, process?.env);
  if (!creds) {
    throw new HttpErr(
      400,
      "Binding Cloudflare Workers AI tidak tersedia di mode lokal Node.js. Deploy ke Cloudflare Workers atau isi ACCOUNT_ID:API_TOKEN.",
    );
  }
  const { json } = await fetchJson(
    `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/run/${model}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${creds.apiToken}`,
      },
      body: JSON.stringify(input),
    },
    t,
  );
  const text = extractWorkersAiText(json);
  if (!text) throw new HttpErr(502, `Model ${model} mengembalikan respons teks kosong.`);
  return text;
}

async function runTextOnce(
  p: ProviderProfile,
  key: string | undefined,
  model: string,
  system: string,
  prompt: string,
  aiBinding: WorkersAiBinding | null,
  temperature: number,
): Promise<string> {
  if (p.kind === "CloudflareAI") {
    return runCloudflareTextOnce(aiBinding, p, key, model, system, prompt, temperature);
  }
  const t = Math.max(p.timeoutSecs || 180, 90);
  if (p.kind === "Gemini") {
    const { json } = await fetchJson(
      joinUrl(p.baseUrl, `/v1beta/models/${encodeURIComponent(model)}:generateContent`),
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key ?? "" },
        body: JSON.stringify({
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 4096, temperature },
        }),
      },
      t,
    );
    const parts = json?.candidates?.[0]?.content?.parts ?? [];
    return parts
      .filter((x: { thought?: boolean }) => !x.thought)
      .map((x: { text?: string }) => x.text ?? "")
      .join("");
  }

  if (p.kind === "Anthropic") {
    const { json } = await fetchJson(
      joinUrl(p.baseUrl, "/v1/messages"),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key ?? "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          temperature: Math.min(1, temperature),
          system,
          messages: [{ role: "user", content: prompt }],
        }),
      },
      t,
    );
    return (json?.content ?? [])
      .filter((c: { type?: string }) => c.type === "text")
      .map((c: { text?: string }) => c.text ?? "")
      .join("");
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const { json } = await fetchJson(
    joinUrl(p.baseUrl, "/chat/completions"),
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature,
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: prompt },
        ],
      }),
    },
    t,
  );
  return json?.choices?.[0]?.message?.content ?? "";
}

async function runImageOnce(
  p: ProviderProfile,
  key: string | undefined,
  model: string,
  prompt: string,
  aspectRatio: ImageAspect,
  referenceImages: string[],
): Promise<string> {
  const t = Math.max(p.timeoutSecs || 180, 90);

  if (p.kind === "Gemini") {
    if (isImagenModel(model)) {
      const { json } = await fetchJson(
        joinUrl(p.baseUrl, `/v1beta/models/${encodeURIComponent(model)}:predict`),
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key ?? "" },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: { sampleCount: 1, aspectRatio },
          }),
        },
        t,
      );
      const pred = json?.predictions?.[0];
      if (!pred?.bytesBase64Encoded) {
        throw new HttpErr(400, "Model Imagen tidak mengembalikan data gambar (does not support response).");
      }
      return `data:${pred.mimeType || "image/png"};base64,${pred.bytesBase64Encoded}`;
    }

    const refParts = referenceImages
      .slice(0, 4)
      .map(dataUrlToInlinePart)
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const { json } = await fetchJson(
      joinUrl(p.baseUrl, `/v1beta/models/${encodeURIComponent(model)}:generateContent`),
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key ?? "" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [...refParts, { text: prompt }] }],
          generationConfig: {
            responseModalities: ["IMAGE", "TEXT"],
            imageConfig: { aspectRatio },
          },
        }),
      },
      t,
    );
    const part = (json?.candidates?.[0]?.content?.parts ?? []).find(
      (x: { inlineData?: { mimeType?: string; data?: string } }) => x.inlineData?.data,
    );
    if (!part) {
      throw new HttpErr(400, "Model tidak mengembalikan data gambar (responseModalities IMAGE tidak didukung).");
    }
    return `data:${part.inlineData.mimeType || "image/png"};base64,${part.inlineData.data}`;
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const size = openAiImageSizeForModel(model, aspectRatio);
  const { json } = await fetchJson(
    joinUrl(p.baseUrl, "/images/generations"),
    {
      method: "POST",
      headers,
      body: JSON.stringify({ model, prompt, n: 1, size }),
    },
    t,
  );
  const first = json?.data?.[0];
  if (first?.b64_json) return `data:image/png;base64,${first.b64_json}`;
  if (first?.url) {
    const r = await fetch(first.url, { signal: AbortSignal.timeout(60000) });
    const bytes = new Uint8Array(await r.arrayBuffer());
    return `data:${r.headers.get("content-type") || "image/png"};base64,${bytesToBase64(bytes)}`;
  }
  throw new HttpErr(400, "Model tidak mengembalikan gambar (invalid model response).");
}

async function runTextWithFallback(
  p: ProviderProfile,
  key: string | undefined,
  system: string,
  prompt: string,
  aiBinding: WorkersAiBinding | null,
  options?: { temperature?: number; creativeMode?: boolean },
) {
  const creativeMode = Boolean(options?.creativeMode);
  const rawTemp = typeof options?.temperature === "number" && Number.isFinite(options.temperature)
    ? options.temperature
    : creativeMode
      ? 0.85
      : 0.6;
  const temperature = Math.max(0.1, Math.min(1.15, rawTemp));

  const preferredFirst =
    p.kind === "CloudflareAI"
      ? creativeMode
        ? CLOUDFLARE_CREATIVE_TEXT_MODELS
        : CLOUDFLARE_FAST_TEXT_MODELS
      : p.kind === "Gemini"
        ? creativeMode
          ? GEMINI_CREATIVE_TEXT_MODELS
          : GEMINI_FAST_TEXT_MODELS
        : [];

  let discovered: DiscoveredModels | undefined;
  let liveFetched = false;
  let knownText = p.discoveredTextModels ?? [];

  if (knownText.length === 0) {
    try {
      discovered = await fetchProviderModels(p, key, aiBinding);
      liveFetched = true;
      knownText = discovered.textModels;
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
      if (isAuthFailure(e.status, e.message)) throw e;
    }
  }

  const tried = new Set<string>();
  const fallbackNotes: string[] = [];
  const errState: { last: HttpErr | null } = { last: null };

  const tryChain = async (candidates: string[], targetProfile = p, targetKey = key, maxAttempts = 6) => {
    let attempts = 0;
    for (const model of candidates) {
      if (tried.has(model) || attempts >= maxAttempts) continue;
      tried.add(model);
      attempts++;
      try {
        const text = await runTextOnce(targetProfile, targetKey, model, system, prompt, aiBinding, temperature);
        return { text, usedModel: model, fallbackNotes, discovered };
      } catch (err) {
        const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
        errState.last = e;
        if (!shouldSwitchModel(e.status, e.message)) throw e;
        fallbackNotes.push(`${model} (${shortReason(e)})`);
      }
    }
    return null;
  };

  const initial = buildCandidateChain({
    autoModel: p.autoModel,
    preferred: p.textModel,
    discovered: knownText,
    fallbackDefaults: DEFAULT_FALLBACK_TEXT[p.kind],
    fastFirst: preferredFirst,
  });
  if (initial.length === 0) {
    throw new HttpErr(400, "Tidak ditemukan model teks yang tersedia untuk profil provider ini.");
  }

  const hit1 = await tryChain(initial);
  if (hit1) return hit1;

  if (!liveFetched) {
    try {
      discovered = await fetchProviderModels(p, key, aiBinding);
      const refreshed = buildCandidateChain({
        autoModel: true,
        discovered: discovered.textModels,
        fastFirst: preferredFirst,
      });
      const hit2 = await tryChain(refreshed);
      if (hit2) return hit2;
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
      if (isAuthFailure(e.status, e.message)) throw e;
    }
  }

  // Last-resort safety net: if an external provider (e.g. Gemini) hit limit, fall back to native Workers AI binding.
  if (p.kind !== "CloudflareAI" && aiBinding) {
    const cfProfile: ProviderProfile = {
      id: "default-cloudflare-ai",
      name: "Cloudflare Workers AI",
      kind: "CloudflareAI",
      baseUrl: "https://api.cloudflare.com/client/v4",
      textModel: "",
      imageModel: "",
      timeoutSecs: p.timeoutSecs || 180,
      autoModel: true,
    };
    const cfHit = await tryChain(
      creativeMode ? CLOUDFLARE_CREATIVE_TEXT_MODELS : CLOUDFLARE_FREE_TEXT_MODELS,
      cfProfile,
      undefined,
    );
    if (cfHit) return cfHit;
  }

  const summary = fallbackNotes.length
    ? `Semua model teks gagal atau terkena limit (${fallbackNotes.join(", ")}).`
    : errState.last?.message || "Gagal memanggil model teks.";
  throw new HttpErr(errState.last?.status ?? 502, summary);
}

async function runImageWithFallback(
  p: ProviderProfile,
  key: string | undefined,
  prompt: string,
  aspectRatio: ImageAspect,
  referenceImages: string[],
  aiBinding: WorkersAiBinding | null,
) {
  if (p.kind === "CloudflareAI") {
    throw new HttpErr(
      400,
      "Generate gambar via Cloudflare Workers AI telah dihapus. Pilih Gemini Web Extension (Chrome) di Pengaturan AI.",
    );
  }
  if (p.kind === "GeminiWebExtension" || p.kind === "FlowWebExtension") {
    throw new HttpErr(
      400,
      "Gemini Web / Google Flow Extension berjalan langsung melalui ekstensi Chrome di browser, bukan lewat /api/ai.",
    );
  }
  if (p.kind === "Anthropic") {
    throw new HttpErr(
      400,
      "Anthropic tidak menyediakan generasi gambar. Gunakan Gemini Web Extension (Chrome), Gemini, atau OpenAI.",
    );
  }

  let discovered: DiscoveredModels | undefined;
  let liveFetched = false;
  let knownImages = p.discoveredImageModels ?? [];

  if (knownImages.length === 0) {
    try {
      discovered = await fetchProviderModels(p, key, aiBinding);
      liveFetched = true;
      knownImages = discovered.imageModels;
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
      if (isAuthFailure(e.status, e.message)) throw e;
    }
  }

  const tried = new Set<string>();
  const fallbackNotes: string[] = [];
  const errState: { last: HttpErr | null } = { last: null };

  const tryChain = async (candidates: string[], targetProfile = p, targetKey = key, maxAttempts = 8) => {
    let attempts = 0;
    for (const model of candidates) {
      if (tried.has(model) || attempts >= maxAttempts) continue;
      tried.add(model);
      attempts++;
      try {
        const image = await runImageOnce(
          targetProfile,
          targetKey,
          model,
          prompt,
          aspectRatio,
          referenceImages,
        );
        return { image, usedModel: model, fallbackNotes, discovered };
      } catch (err) {
        const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
        errState.last = e;
        if (!shouldSwitchModel(e.status, e.message)) throw e;
        fallbackNotes.push(`${model} (${shortReason(e)})`);
      }
    }
    return null;
  };

  const initial = buildCandidateChain({
    autoModel: p.autoModel,
    preferred: p.imageModel,
    discovered: knownImages,
    fallbackDefaults: liveFetched ? [] : DEFAULT_FALLBACK_IMAGE[p.kind],
  });

  if (initial.length === 0) {
    throw new HttpErr(
      400,
      "Provider terhubung, tetapi tidak ditemukan model generate gambar yang tersedia pada akun ini.",
    );
  }

  const hit1 = await tryChain(initial);
  if (hit1) return hit1;

  if (!liveFetched) {
    try {
      discovered = await fetchProviderModels(p, key, aiBinding);
      const refreshed = buildCandidateChain({
        autoModel: true,
        discovered: discovered.imageModels,
      });
      const hit2 = await tryChain(refreshed);
      if (hit2) return hit2;
    } catch (err) {
      const e = err instanceof HttpErr ? err : new HttpErr(500, (err as Error).message);
      if (isAuthFailure(e.status, e.message)) throw e;
    }
  }

  const summary = fallbackNotes.length
    ? `Semua model gambar yang tersedia terkena limit atau gagal (${fallbackNotes.join(", ")}).`
    : errState.last?.message || "Gagal membuat gambar.";
  throw new HttpErr(errState.last?.status ?? 502, summary);
}

async function runTtsOnce(
  p: ProviderProfile,
  key: string | undefined,
  model: string,
  text: string,
  voice: string,
  styleInstruction: string,
): Promise<{ audio: string; mimeType: string }> {
  const t = Math.max(p.timeoutSecs || 90, 45);
  if (p.kind === "Gemini") {
    if (!key) {
      throw new HttpErr(
        401,
        "Gemini API Key diperlukan untuk generate TTS Narator. Isi Gemini API Key di Pengaturan AI atau upload file audio MP3/WAV langsung.",
      );
    }
    const ttsPrompt = styleInstruction
      ? `${styleInstruction}\n\nBacakan naskah berikut ini persis kata demi kata tanpa tambahan pembuka/penutup:\n${text}`
      : text;
    const { json } = await fetchJson(
      joinUrl(p.baseUrl, `/v1beta/models/${encodeURIComponent(model)}:generateContent`),
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: ttsPrompt }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voice || "Puck",
                },
              },
            },
          },
        }),
      },
      t,
    );
    const parts = json?.candidates?.[0]?.content?.parts ?? [];
    const inline = parts.find(
      (x: { inlineData?: { data?: string; mimeType?: string } }) => x?.inlineData?.data,
    )?.inlineData as { data: string; mimeType?: string } | undefined;
    if (!inline?.data) {
      throw new HttpErr(502, `Model Gemini TTS (${model}) tidak mengembalikan data audio.`);
    }
    const rawMime = String(inline.mimeType || "audio/L16;codec=pcm;rate=24000");
    if (/pcm|L16/i.test(rawMime)) {
      const rate = parsePcmRateFromMime(rawMime);
      return {
        audio: buildWavDataUrlFromPcmBase64(inline.data, rate),
        mimeType: "audio/wav",
      };
    }
    return {
      audio: `data:${rawMime};base64,${inline.data}`,
      mimeType: rawMime,
    };
  }

  if (p.kind === "OpenAI" || p.kind === "OpenAICompatible") {
    if (!key && p.kind === "OpenAI") {
      throw new HttpErr(
        401,
        "OpenAI API Key diperlukan untuk OpenAI TTS. Isi API Key di Pengaturan AI atau pilih Gemini TTS / upload MP3/WAV.",
      );
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (key) headers.authorization = `Bearer ${key}`;
    const payload: Record<string, unknown> = {
      model,
      voice: voice || "alloy",
      input: text,
      response_format: "mp3",
    };
    if (styleInstruction && /gpt-4o-mini-tts/i.test(model)) {
      payload.instructions = styleInstruction;
    }
    const res = await fetch(joinUrl(p.baseUrl, "/audio/speech"), {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(t * 1000),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      throw parseErr(res.status, res.statusText, raw);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < 64) {
      throw new HttpErr(502, `Model TTS (${model}) mengembalikan file audio kosong.`);
    }
    return {
      audio: `data:audio/mpeg;base64,${bytesToBase64(bytes)}`,
      mimeType: "audio/mpeg",
    };
  }

  throw new HttpErr(
    400,
    `Provider ${p.kind} tidak mendukung generate TTS. Gunakan Gemini API (gemini-2.5-flash-preview-tts) atau OpenAI TTS.`,
  );
}

async function runTtsWithFallback(
  p: ProviderProfile,
  key: string | undefined,
  text: string,
  voice: string,
  styleInstruction: string,
  requestedModel?: string,
) {
  const cleanText = text.trim();
  if (!cleanText) {
    throw new HttpErr(400, "Teks narasi untuk TTS masih kosong.");
  }
  const defaults =
    p.kind === "Gemini"
      ? ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"]
      : ["gpt-4o-mini-tts", "tts-1"];
  const models = Array.from(
    new Set([requestedModel?.trim(), ...defaults].filter((m): m is string => Boolean(m))),
  );
  const fallbackNotes: string[] = [];
  let lastErr: HttpErr | null = null;
  for (const model of models) {
    try {
      const res = await runTtsOnce(p, key, model, cleanText, voice, styleInstruction);
      return {
        audio: res.audio,
        mimeType: res.mimeType,
        usedModel: model,
        fallbackNotes: fallbackNotes.length > 0 ? fallbackNotes : undefined,
      };
    } catch (err) {
      const httpErr = err instanceof HttpErr ? err : new HttpErr(502, (err as Error).message);
      lastErr = httpErr;
      if (isAuthFailure(httpErr.status, httpErr.message)) throw httpErr;
      if (!shouldSwitchModel(httpErr.status, httpErr.message)) throw httpErr;
      fallbackNotes.push(`${model}: ${shortReason(httpErr)}`);
    }
  }
  throw new HttpErr(
    lastErr?.status ?? 502,
    fallbackNotes.length > 0
      ? `Semua model TTS gagal (${fallbackNotes.join(", ")}).`
      : lastErr?.message || "Gagal membuat audio TTS.",
  );
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Body JSON tidak valid." }, { status: 400 });
  }

  const rawProfile = body.profile;
  if (!rawProfile?.kind) {
    return Response.json({ ok: false, error: "Profil provider AI tidak lengkap." }, { status: 400 });
  }
  const p: ProviderProfile =
    rawProfile.kind === "CloudflareAI" && !rawProfile.baseUrl
      ? { ...rawProfile, baseUrl: "https://api.cloudflare.com/client/v4" }
      : rawProfile;

  if (!p.baseUrl) {
    return Response.json({ ok: false, error: "Profil provider AI tidak lengkap." }, { status: 400 });
  }
  try {
    const parsed = new URL(p.baseUrl);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname))) {
      return Response.json(
        { ok: false, error: "HTTP tanpa TLS hanya diizinkan untuk alamat localhost / 127.0.0.1." },
        { status: 400 },
      );
    }
  } catch {
    return Response.json({ ok: false, error: "Base URL tidak valid." }, { status: 400 });
  }

  const aiBinding = await getCloudflareAiBinding();
  const key = body.key || envKeyFor(p, body.op);
  try {
    if (body.op === "test" || body.op === "discover") {
      const discovered = await fetchProviderModels(p, key, aiBinding);
      const viaBinding = p.kind === "CloudflareAI" && Boolean(aiBinding);
      const textMsg = viaBinding
        ? `Terhubung ke binding Cloudflare Workers AI (teks saja, tanpa API key): ${discovered.textModels.length} model teks siap dipakai. Gambar dijalankan oleh Gemini Web Extension.`
        : discovered.textModels.length > 0 || discovered.imageModels.length > 0
          ? `Terhubung: ${discovered.textModels.length} model teks dan ${discovered.imageModels.length} model gambar terdeteksi. Fallback otomatis aktif.`
          : `Terhubung (${discovered.totalCount} model terdeteksi).`;
      return Response.json({ ok: true, text: textMsg, discovered });
    }
    if (body.op === "text") {
      const out = await runTextWithFallback(p, key, body.system ?? "", body.prompt ?? "", aiBinding, {
        temperature: body.temperature,
        creativeMode: body.creativeMode,
      });
      return Response.json({ ok: true, ...out });
    }
    if (body.op === "tts") {
      const out = await runTtsWithFallback(
        p,
        key,
        body.prompt ?? "",
        body.ttsVoice ?? "",
        body.ttsStyle ?? "",
        body.ttsModel,
      );
      return Response.json({ ok: true, ...out });
    }
    const safeImagePrompt = sanitizePromptForFlowPolicy(body.prompt ?? "", { kind: "image" }).prompt;
    const out = await runImageWithFallback(
      p,
      key,
      safeImagePrompt,
      body.aspectRatio ?? "16:9",
      body.referenceImages ?? [],
      aiBinding,
    );
    return Response.json({ ok: true, ...out });
  } catch (err) {
    if (err instanceof HttpErr) {
      return Response.json({ ok: false, status: err.status, error: err.message });
    }
    return Response.json({ ok: false, error: `Gagal memanggil provider AI: ${(err as Error).message}` });
  }
}
