import { detectRuntime } from "@/lib/serverPipeline";

export async function GET() {
  const status = await detectRuntime();
  return Response.json({ ok: true, runtime: status });
}
