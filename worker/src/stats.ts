// Privacy-safe `POST /api/stats` ingestion handler:
// - Honors `Sec-GPC: 1` (returns 204, writes to NEITHER AE nor PostHog).
// - Enforces strict Origin, Content-Type, 1024-byte streaming body cap, and enum/UUIDv4 schema.
// - Writes coarse aggregates to Workers Analytics Engine (zero page_id, IP, or raw hash).
// - Optionally forwards anonymized funnel milestones to PostHog via `ctx.waitUntil` (4s timeout).

import { SITE_ORIGIN } from "../../web/js/ext/econSim/site.js";
import { TELEMETRY_EVENTS, TELEMETRY_LENSES } from "../../web/js/ext/econSim/telemetry.js";
import { FLAGSHIP_SCENARIOS } from "../../web/js/sim/scenarios.js";
import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { SECURITY_NO_STORE_HEADERS, type WorkerEnv } from "./env.ts";

const MAX_BODY_BYTES = 1024;
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
export const POSTHOG_TIMEOUT_MS = 4000;

const ALLOWED_EVENTS = new Set<string>(TELEMETRY_EVENTS);
const ALLOWED_LENSES = new Set<string>(TELEMETRY_LENSES);
const ALLOWED_SCENARIOS = new Set<string>([
  "custom",
  ...FLAGSHIP_SCENARIOS.map((sc) => sc.slug),
]);
const ALLOWED_KEYS = new Set([
  "v",
  "event",
  "page_id",
  "scenario",
  "lens",
  "turn",
  "features",
]);

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCAL_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;
const PROD_ORIGIN = SITE_ORIGIN.trim().replace(/\/+$/, "");

export interface ValidatedStatsPayload {
  v: 1;
  event: string;
  page_id: string;
  scenario: string;
  lens: string;
  turn: number;
  features: number;
}

export interface StatsHandlerOptions {
  fetchFn?: typeof fetch;
  posthogTimeoutMs?: number;
}

function isOriginAllowed(originHeader: string | null, requestUrl: URL): boolean {
  if (!originHeader) return false;
  const origin = originHeader.trim().replace(/\/+$/, "");
  if (PROD_ORIGIN && origin === PROD_ORIGIN) return true;
  const isLocalRequest = requestUrl.hostname === "127.0.0.1" || requestUrl.hostname === "localhost";
  if (isLocalRequest && LOCAL_ORIGIN_RE.test(origin)) return true;
  return false;
}

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const clean = contentType.trim().toLowerCase();
  return clean === "application/json" || clean.startsWith("application/json;");
}

async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413 }> {
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const parsedLen = Number(clHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  const body = request.body;
  if (!body) {
    return { ok: false, status: 400 };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancel errors.
        }
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors.
    }
  }

  if (total === 0) return { ok: false, status: 400 };

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(merged);
    return { ok: true, text };
  } catch {
    return { ok: false, status: 400 };
  }
}

export function validateStatsPayload(raw: unknown): ValidatedStatsPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== ALLOWED_KEYS.size) return null;
  for (const k of keys) {
    if (!ALLOWED_KEYS.has(k)) return null;
  }

  if (obj.v !== 1) return null;
  if (typeof obj.event !== "string" || !ALLOWED_EVENTS.has(obj.event)) return null;
  if (typeof obj.page_id !== "string" || !UUID_V4_RE.test(obj.page_id)) return null;
  if (typeof obj.scenario !== "string" || !ALLOWED_SCENARIOS.has(obj.scenario)) return null;
  if (typeof obj.lens !== "string" || !ALLOWED_LENSES.has(obj.lens)) return null;
  if (typeof obj.turn !== "number" || !Number.isInteger(obj.turn) || obj.turn < 0 || obj.turn > 20) {
    return null;
  }
  if (
    typeof obj.features !== "number"
    || !Number.isInteger(obj.features)
    || obj.features < 0
    || obj.features > 15
  ) {
    return null;
  }

  return {
    v: 1,
    event: obj.event,
    page_id: obj.page_id,
    scenario: obj.scenario,
    lens: obj.lens,
    turn: obj.turn,
    features: obj.features,
  };
}

export function resolvePostHogEndpoint(rawHost: string | undefined): string | null {
  const candidate = rawHost?.trim() || DEFAULT_POSTHOG_HOST;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "posthog.com" && !host.endsWith(".posthog.com")) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname.replace(/\/+$/, "") !== "") return null;
  return `${parsed.origin}/i/v0/e/`;
}

async function forwardToPostHog(
  payload: ValidatedStatsPayload,
  apiKey: string,
  endpoint: string,
  fetchFn: typeof fetch | undefined,
  timeoutMs: number,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const reqInit: RequestInit = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "usacivics-worker/1.1",
      },
      body: JSON.stringify({
        api_key: apiKey,
        event: payload.event,
        distinct_id: payload.page_id,
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          schema: 1,
          model: MODEL_VERSION,
          scenario: payload.scenario,
          lens: payload.lens,
          turn: payload.turn,
          features: payload.features,
        },
      }),
      // Use "manual" (never follows 3xx redirects; works on all workerd versions/dates without
      // `fetch_redirect_error`, where "error" rejects with TypeError pre-2026-12-22).
      redirect: "manual",
      signal: controller.signal,
    };
    const res = fetchFn ? await fetchFn(endpoint, reqInit) : await fetch(endpoint, reqInit);
    // Drain tiny response body so workerd never warns about stalled/unread responses.
    await res.text().catch(() => "");
    if (!res.ok) {
      console.warn("[stats] posthog_http_error", res.status);
    } else {
      console.log("[stats] posthog_ok", {
        status: res.status,
        keyPrefixPhc: apiKey.startsWith("phc_"),
        keyLen: apiKey.length,
      });
    }
  } catch (err) {
    // Isolate PostHog outages/timeouts completely from user-facing responses.
    console.warn("[stats] posthog_fetch_error", err instanceof Error ? err.name : "unknown");
  } finally {
    clearTimeout(timer);
  }
}

export async function handleStatsRequest(
  request: Request,
  env: WorkerEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  opts: StatsHandlerOptions = {},
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, {
      status: 405,
      headers: {
        Allow: "POST",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  // Honor Global Privacy Control strictly: drop without writing to AE or PostHog.
  if (request.headers.get("sec-gpc")?.trim() === "1") {
    return new Response(null, {
      status: 204,
      headers: SECURITY_NO_STORE_HEADERS,
    });
  }

  const requestUrl = new URL(request.url);
  if (!isOriginAllowed(request.headers.get("origin"), requestUrl)) {
    return new Response("Forbidden\n", {
      status: 403,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return new Response("Unsupported Media Type\n", {
      status: 415,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  // Fail-closed rate limit AHEAD of body read: missing or throwing STATS_RL returns 429.
  let rateAllowed = false;
  if (env.STATS_RL) {
    try {
      const callerKey = request.headers.get("cf-connecting-ip")?.trim() || "anon";
      const rl = await env.STATS_RL.limit({ key: callerKey });
      rateAllowed = Boolean(rl?.success);
    } catch {
      rateAllowed = false;
    }
  }
  if (!rateAllowed) {
    return new Response("Too Many Requests\n", {
      status: 429,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  const readRes = await readBoundedText(request, MAX_BODY_BYTES);
  if (!readRes.ok) {
    return new Response(readRes.status === 413 ? "Payload Too Large\n" : "Bad Request\n", {
      status: readRes.status,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readRes.text);
  } catch {
    return new Response("Bad Request\n", {
      status: 400,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  const payload = validateStatsPayload(parsed);
  if (!payload) {
    return new Response("Bad Request\n", {
      status: 400,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...SECURITY_NO_STORE_HEADERS,
      },
    });
  }

  // Primary sink: Workers Analytics Engine (zero page_id, IP, or raw sim hash).
  try {
    env.STATS?.writeDataPoint({
      indexes: [payload.event],
      blobs: ["1", payload.event, payload.scenario, payload.lens, MODEL_VERSION],
      doubles: [payload.turn, payload.features, 1],
    });
  } catch {
    // Never fail telemetry beacon response on AE errors.
  }

  // Optional secondary sink: server-side anonymized PostHog capture in background.
  const posthogKey = env.POSTHOG_API_KEY?.trim();
  const posthogEndpoint = resolvePostHogEndpoint(env.POSTHOG_HOST);
  if (posthogKey && posthogEndpoint) {
    const timeoutMs = opts.posthogTimeoutMs ?? POSTHOG_TIMEOUT_MS;
    ctx.waitUntil(
      forwardToPostHog(payload, posthogKey, posthogEndpoint, opts.fetchFn, timeoutMs),
    );
  } else {
    console.warn("[stats] posthog_skipped", {
      hasKey: Boolean(posthogKey),
      endpointOk: Boolean(posthogEndpoint),
    });
  }

  return new Response(null, {
    status: 204,
    headers: SECURITY_NO_STORE_HEADERS,
  });
}
