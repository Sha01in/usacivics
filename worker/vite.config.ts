import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig, type Plugin } from "vite";

const WORKER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const HEADERS_SRC = path.join(WORKER_ROOT, "_headers");

/**
 * Post-processes the built client static-assets directory so:
 * 1. `dev/` (copied from `../web/dev`) is completely removed and ignored via `.assetsignore`.
 * 2. `worker/_headers` is copied into the built client assets root without touching `../web/`.
 */
function stripDevAndAttachHeaders(): Plugin {
  let clientOutDir = path.join(WORKER_ROOT, "dist", "client");

  return {
    name: "usacivics-strip-dev-and-attach-headers",
    apply: "build",
    configResolved(config) {
      const clientEnv = config.environments?.client;
      const outDir = clientEnv?.build?.outDir ?? config.build?.outDir ?? "dist/client";
      clientOutDir = path.resolve(config.root, outDir);
    },
    closeBundle() {
      // Only run on the client environment build (not the worker server environment).
      if (this.environment && this.environment.name !== "client") {
        return;
      }
      if (!fs.existsSync(clientOutDir)) {
        return;
      }

      const devDir = path.join(clientOutDir, "dev");
      if (fs.existsSync(devDir)) {
        fs.rmSync(devDir, { recursive: true, force: true });
      }

      const assetsIgnorePath = path.join(clientOutDir, ".assetsignore");
      fs.writeFileSync(assetsIgnorePath, "dev/\n", "utf8");

      const headersDest = path.join(clientOutDir, "_headers");
      const headersContent = fs.readFileSync(HEADERS_SRC, "utf8").replace(/\r\n/g, "\n");
      fs.writeFileSync(headersDest, headersContent, "utf8");
    },
  };
}

export default defineConfig({
  publicDir: "../web",
  plugins: [
    cloudflare(),
    stripDevAndAttachHeaders(),
  ],
});
