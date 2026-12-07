import type { RuntimeStatus } from "./types";
import { getCloudflareAiBinding, getCloudflareEnvVar } from "./cfEnv";
import { getServerSupabaseConfigAsync } from "./supabaseSync";

export function isCloudflareWorkers(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.userAgent === "string" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}

export function isServerlessRuntime(): boolean {
  return Boolean(
    isCloudflareWorkers() ||
      process?.env?.VERCEL ||
      process?.env?.AWS_LAMBDA_FUNCTION_NAME ||
      process?.env?.CF_PAGES ||
      process?.env?.CLOUDFLARE_WORKERS,
  );
}

export async function detectRuntime(): Promise<RuntimeStatus> {
  const isServerless = isServerlessRuntime();

  const [
    workersAiBinding,
    supabaseCfg,
    cfAccountId,
    cfApiToken,
    geminiKey,
    geminiImgKey,
    openAiKey,
  ] = await Promise.all([
    getCloudflareAiBinding().then(Boolean),
    getServerSupabaseConfigAsync(),
    getCloudflareEnvVar("CLOUDFLARE_ACCOUNT_ID"),
    getCloudflareEnvVar("CLOUDFLARE_API_TOKEN"),
    getCloudflareEnvVar("GEMINI_API_KEY"),
    getCloudflareEnvVar("GEMINI_IMAGE_API_KEY"),
    getCloudflareEnvVar("OPENAI_API_KEY"),
  ]);

  return {
    mode: "web-serverless",
    isServerless,
    supabaseConnected: Boolean(supabaseCfg),
    workersAiBinding,
    serverKeys: {
      cloudflareAi: workersAiBinding || Boolean(cfAccountId && cfApiToken),
      gemini: Boolean(geminiKey),
      geminiImage: Boolean(geminiImgKey || geminiKey),
      openai: Boolean(openAiKey),
    },
  };
}
