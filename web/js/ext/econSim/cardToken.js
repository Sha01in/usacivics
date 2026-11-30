// Pure DOM-free, zero-import transport token codec for `/c/<token>` custom scenario URLs.
// Single source of truth imported by both client (`shareLinks.js`) and Cloudflare Worker (`worker/src/`).
//
// Why a transport token?
//   Canonical `#sim=` hashes use RFC-3986 fragment-safe punctuation (`.`, `~`, `!`, `*`, `_`, `-`).
//   Social auto-linkifiers (X, Slack, Discord, GFM, iMessage) can split or truncate URLs containing
//   `!`, `*`, `~`, or trailing `.`. Mapping every valid `SIM_HASH_RE` string bijectively into
//   `/^h[0-9a-zA-Z-]+$/` (never ending in `-`) makes every `/c/<token>` path immune to link truncation
//   while remaining lossless across v1, v2, and v3 hashes with zero storage or lookup tables.

export const SIM_HASH_RE = /^[0-9a-zA-Z.~!*_-]+$/;
export const CARD_TOKEN_RE = /^h[0-9a-zA-Z-]+$/;

const MAX_SIM_HASH_LEN = 512;
const MAX_TOKEN_LEN = 1024;

const ENCODE_MAP = Object.freeze({
  "-": "-h",
  ".": "-d",
  "~": "-s",
  "!": "-r",
  "*": "-c",
  "_": "-f",
});

const DECODE_MAP = Object.freeze({
  h: "-",
  d: ".",
  s: "~",
  r: "!",
  c: "*",
  f: "_",
});

/**
 * Losslessly encode any valid `SIM_HASH_RE` string (v1/v2/v3) into a linkifier-safe
 * transport token matching `/^h[0-9a-zA-Z-]+$/` that never ends with `-`.
 *
 * @param {string} simHash
 * @returns {string|null}
 */
export function encodeSimTransportToken(simHash) {
  if (typeof simHash !== "string" || simHash.length === 0 || simHash.length > MAX_SIM_HASH_LEN) {
    return null;
  }
  if (!SIM_HASH_RE.test(simHash)) return null;

  let out = "h";
  for (let i = 0; i < simHash.length; i++) {
    const ch = simHash[i];
    const mapped = ENCODE_MAP[ch];
    out += mapped !== undefined ? mapped : ch;
  }

  if (out.length > MAX_TOKEN_LEN || out.endsWith("-") || !CARD_TOKEN_RE.test(out)) {
    return null;
  }
  return out;
}

/**
 * Decode a `/c/<token>` transport token back into the exact original `SIM_HASH_RE` string.
 * Returns `null` on malformed input, unknown escapes, trailing `-`, or length violations.
 *
 * @param {string} token
 * @returns {string|null}
 */
export function decodeSimTransportToken(token) {
  if (typeof token !== "string" || token.length < 2 || token.length > MAX_TOKEN_LEN) {
    return null;
  }
  if (!CARD_TOKEN_RE.test(token) || token.endsWith("-")) {
    return null;
  }

  let out = "";
  for (let i = 1; i < token.length; i++) {
    const ch = token[i];
    if (ch === "-") {
      if (i + 1 >= token.length) return null;
      const esc = token[++i];
      const decoded = DECODE_MAP[esc];
      if (decoded === undefined) return null;
      out += decoded;
    } else {
      out += ch;
    }
  }

  if (out.length === 0 || out.length > MAX_SIM_HASH_LEN || !SIM_HASH_RE.test(out)) {
    return null;
  }
  return out;
}

/**
 * Parse a `/c/<segment>` route parameter accepting either an encoded `h...` transport token
 * or a raw `SIM_HASH_RE` string (e.g. `3.cm.10.sh*fm`), returning `{ simHash, encoded, wasEncoded }`
 * or `null` if invalid.
 *
 * @param {string} segment
 * @returns {{ simHash: string, encoded: string, wasEncoded: boolean }|null}
 */
export function parseCardRouteToken(segment) {
  if (typeof segment !== "string" || segment.length === 0) return null;

  if (segment === "h" || CARD_TOKEN_RE.test(segment)) {
    const simHash = decodeSimTransportToken(segment);
    if (!simHash) return null;
    return { simHash, encoded: segment, wasEncoded: true };
  }

  if (segment.length <= MAX_SIM_HASH_LEN && SIM_HASH_RE.test(segment)) {
    const encoded = encodeSimTransportToken(segment);
    if (!encoded) return null;
    return { simHash: segment, encoded, wasEncoded: false };
  }

  return null;
}
