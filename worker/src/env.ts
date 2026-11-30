// Thin WorkerEnv extension over `cf workers types`-generated `Cloudflare.Env`.
// Optional PostHog runtime secrets/vars are never hardcoded in source or cloudflare.config.ts.

export interface WorkerEnv extends Cloudflare.Env {
  POSTHOG_API_KEY?: string;
  POSTHOG_HOST?: string;
}

export const SECURITY_BASE_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
} as const;

export const SECURITY_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  ...SECURITY_BASE_HEADERS,
} as const;
