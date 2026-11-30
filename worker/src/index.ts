import { MODEL_VERSION } from "../../web/js/sim/types.js";
import { handleCardRequest } from "./cardRoute.ts";
import { CARD_BUILD_ID } from "./cardSim.ts";
import { SECURITY_NO_STORE_HEADERS, type WorkerEnv } from "./env.ts";
import { getSlimBaseline } from "./slimBaseline.ts";
import { handleStatsRequest } from "./stats.ts";

const DEV_PATH_RE = /^\/dev(?:\/|$)/;

function isBlockedDevPath(pathname: string): boolean {
  if (DEV_PATH_RE.test(pathname.toLowerCase())) return true;
  try {
    const decoded = decodeURIComponent(pathname);
    if (DEV_PATH_RE.test(decoded.toLowerCase())) return true;
  } catch {
    // Malformed percent-encoding; do not crash.
  }
  return false;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Defense-in-depth: block /dev, /dev/*, /DEV/*, and percent-encoded variants (e.g. /%64ev/*).
    if (isBlockedDevPath(pathname)) {
      return new Response("Not Found\n", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          ...SECURITY_NO_STORE_HEADERS,
        },
      });
    }

    if (pathname === "/api/health") {
      const baseline = getSlimBaseline();
      const body = JSON.stringify({
        ok: true,
        modelVersion: MODEL_VERSION,
        cardBuildId: CARD_BUILD_ID,
        slimBaselineStates: baseline.regional.nStates,
        slimBaselineUnits: baseline.regional.nStateUnits,
        sourceSha256: baseline.sourceSha256.slice(0, 12),
      });
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...SECURITY_NO_STORE_HEADERS,
        },
      });
    }

    if (pathname === "/api/stats") {
      return handleStatsRequest(request, env, ctx);
    }

    if (pathname === "/c" || pathname.startsWith("/c/")) {
      return handleCardRequest(request, env, ctx);
    }

    // Fallthrough to static assets (/, /about, /s/*, /og/*, /data/*, /js/*, /css/*).
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
