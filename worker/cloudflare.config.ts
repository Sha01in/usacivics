import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  accountId: "823720e107167cc4ec7a7efcc4221115",
  worker: {
    name: "usacivics",
    compatibilityDate: "2026-11-29",
    entrypoint,
    domains: ["civics.playxtechnologies.com"],
    workersDev: false,
    previewUrls: false,
    limits: { cpuMs: 5000 },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        invocationLogs: false,
        persist: true,
      },
      traces: {
        enabled: false,
      },
    },
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
      runWorkerFirst: ["/api/*", "/c/*", "/dev", "/dev/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      STATS: bindings.analyticsEngineDataset({ name: "usacivics_stats" }),
      OG_RL_CALLER: bindings.rateLimit({
        namespace: "1001",
        simple: { limit: 30, period: 60 },
      }),
      OG_RL_COLO: bindings.rateLimit({
        namespace: "1002",
        simple: { limit: 60, period: 60 },
      }),
      STATS_RL: bindings.rateLimit({
        namespace: "1003",
        simple: { limit: 30, period: 60 },
      }),
    },
  },
});
