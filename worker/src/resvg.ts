// Lazy memoized `@resvg/resvg-wasm` wrapper for Cloudflare Workers (workerd).
// Keeps WASM instantiation strictly off HTML / stats routes: `initWasm` runs only
// on the first admitted PNG rasterization and is memoized across isolate requests.
// Always copies `asPng()` bytes and frees both `RenderedImage` and `Resvg` in `finally`.

import { initWasm, Resvg, type ResvgRenderOptions } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import ebGaramondBoldBuf from "./fonts/EBGaramond-Bold.ttf.bin";
import interBoldBuf from "./fonts/Inter-Bold.ttf.bin";
import interRegularBuf from "./fonts/Inter-Regular.ttf.bin";

let wasmInitPromise: Promise<void> | null = null;
let cachedFonts: Uint8Array[] | null = null;

/** Lazily initialize `resvg-wasm` once per Worker isolate; resets promise on error. */
export function ensureResvgWasm(): Promise<void> {
  if (!wasmInitPromise) {
    wasmInitPromise = initWasm(resvgWasm).catch((err) => {
      wasmInitPromise = null;
      throw err;
    });
  }
  return wasmInitPromise;
}

/** Return the memoized bundled OFL TTF font buffers (EB Garamond Bold + Inter 400/700). */
export function getBundledFontBuffers(): Uint8Array[] {
  if (!cachedFonts) {
    cachedFonts = [
      new Uint8Array(ebGaramondBoldBuf),
      new Uint8Array(interRegularBuf),
      new Uint8Array(interBoldBuf),
    ];
  }
  return cachedFonts;
}

export interface RenderPngResult {
  png: Uint8Array;
  width: number;
  height: number;
  initMs: number;
  renderMs: number;
  totalMs: number;
}

/**
 * Rasterize an SVG document into an owned `Uint8Array` PNG buffer using `@resvg/resvg-wasm`,
 * freeing both the WASM `RenderedImage` and `Resvg` instances deterministically in `finally`.
 */
export async function renderSvgToPng(
  svg: string,
  options: Omit<ResvgRenderOptions, "font"> & {
    defaultFontFamily?: string;
    sansSerifFamily?: string;
    serifFamily?: string;
    fontBuffers?: Uint8Array[];
  } = {},
): Promise<RenderPngResult> {
  const tStart = performance.now();
  await ensureResvgWasm();
  const tInitDone = performance.now();

  const {
    defaultFontFamily = "Inter",
    sansSerifFamily = "Inter",
    serifFamily = "EB Garamond",
    fontBuffers = getBundledFontBuffers(),
    ...rest
  } = options;

  let resvg: InstanceType<typeof Resvg> | null = null;
  let rendered: ReturnType<InstanceType<typeof Resvg>["render"]> | null = null;
  try {
    resvg = new Resvg(svg, {
      ...rest,
      font: {
        fontBuffers,
        defaultFontFamily,
        sansSerifFamily,
        serifFamily,
      },
    });
    rendered = resvg.render();
    const width = rendered.width;
    const height = rendered.height;
    // Copy PNG bytes out of WASM linear memory before freeing the RenderedImage handle.
    const png = new Uint8Array(rendered.asPng());
    const tEnd = performance.now();
    return {
      png,
      width,
      height,
      initMs: tInitDone - tStart,
      renderMs: tEnd - tInitDone,
      totalMs: tEnd - tStart,
    };
  } finally {
    if (rendered) {
      rendered.free();
    }
    if (resvg) {
      resvg.free();
    }
  }
}
