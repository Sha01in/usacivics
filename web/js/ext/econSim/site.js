// Canonical production site origin for static `/s/<slug>/` Open Graph & Twitter/X card URLs.
//
// Configuration for production launch:
//   - Leave empty ("") for local development and Docker runs (`http://127.0.0.1:8770`).
//     When empty, `tools/build_share_pages.js` omits absolute `og:url` / `og:image` / `canonical`
//     tags while keeping relative redirects (`../../#sim=...`) functional, and `brand.js` falls
//     back to `"usaciv-sim"` on exported Share Cards.
//   - Before public launch, follow this exact 4-step deploy sequence:
//       1. Set SITE_ORIGIN below to the canonical HTTPS origin with no trailing slash
//          (e.g. `"https://usaciv.example.com"`).
//       2. Re-capture all 11 1200x630 OG PNGs so baked card footers carry the live host:
//          `node tools/capture_og_cards.js`
//       3. Rebuild static `/s/<slug>/`, `web/about.html`, and `web/index.html` OG tags:
//          `node tools/build_share_pages.js`
//       4. Verify zero drift & non-empty origin:
//          `node tools/build_share_pages.js --check --require-origin`
//     (Note: once SITE_ORIGIN is non-empty, update the two localhost empty-origin test
//      assertions in `tests/js/v10_sensitivity.test.js` and `tests/js/v10_launch.test.js`.)
//
// Core `web/js/ui/share.js` `SITE_URL` remains intentionally untouched (`""`).

export const SITE_ORIGIN = "";
