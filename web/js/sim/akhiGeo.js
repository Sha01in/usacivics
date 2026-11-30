// Frozen schematic pointy-top odd-r hex silhouettes and geographic housing-constraint
// calculator for off-map Alaska (24 hexes) and Hawaii (7 hexes).
// Pure DOM-free ES module; imports strictly within web/js/sim/.

import { PARAMS_V3 } from "./params.js";

export const AKHI_CAPTION = "schematic \u00b7 not to scale";

// Pointy-top "odd-r" hex neighbour offsets matching web/js/hex.js and web/js/sim/baseline.js.
const HEX_NEIGHBOURS = Object.freeze([
  Object.freeze([
    Object.freeze([1, 0]),
    Object.freeze([0, 1]),
    Object.freeze([-1, 1]),
    Object.freeze([-1, 0]),
    Object.freeze([-1, -1]),
    Object.freeze([0, -1]),
  ]),
  Object.freeze([
    Object.freeze([1, 0]),
    Object.freeze([1, 1]),
    Object.freeze([0, 1]),
    Object.freeze([-1, 0]),
    Object.freeze([0, -1]),
    Object.freeze([1, -1]),
  ]),
]);

const CITY_DEFS = Object.freeze({
  F: Object.freeze({ id: "fairbanks", name: "Fairbanks", code: "F" }),
  A: Object.freeze({ id: "anchorage", name: "Anchorage", code: "A" }),
  J: Object.freeze({ id: "juneau", name: "Juneau", code: "J" }),
  H: Object.freeze({ id: "honolulu", name: "Honolulu", code: "H" }),
});

// Exact pointy-top odd-r masks: Alaska (24 hexes, 9x6) and Hawaii (7 hexes, 6x5).
const AK_MASK = Object.freeze([
  ". . . # # # . . .",
  ". # # # F # . . .",
  "# # # # # # . . .",
  ". # # # A # # . .",
  ". . # . . . . J .",
  ". # . . . . . . #",
]);

// Discrete terrain relief tier per hex (0 = lowland/coastal plain, 1 = coastal range, 2 = alpine peak).
const AK_RELIEF = Object.freeze([
  ". . . 0 0 0 . . .",
  ". 0 0 0 0 0 . . .",
  "0 0 0 0 0 0 . . .",
  ". 0 0 2 0 0 0 . .",
  ". . 0 . . . . 1 .",
  ". 0 . . . . . . 0",
]);

// Adjacent Canadian (Yukon / British Columbia) land-border hexes on Alaska's eastern edge.
// Represented on a 10x6 padded coordinate grid ("B" = non-water land border).
const AK_BORDER_MASK = Object.freeze([
  ". . . . . . B . . .",
  ". . . . . . B . . .",
  ". . . . . . B B . .",
  ". . . . . . . B . .",
  ". . . . . . . . B B",
  ". . . . . . . . . B",
]);

const HI_MASK = Object.freeze([
  "# . . . . .",
  ". H . . . .",
  ". . # # . .",
  ". . . . # #",
  ". . . . # .",
]);

// Discrete volcanic relief tier per hex (Kaua'i 1, Maui 1, Hawai'i peak 2).
const HI_RELIEF = Object.freeze([
  "1 . . . . .",
  ". 0 . . . .",
  ". . 0 1 . .",
  ". . . . 2 0",
  ". . . . 0 .",
]);

function parseGrid(abbr, name, maskRows, reliefRows, borderMaskRows = null) {
  const rows = maskRows.length;
  let cols = 0;
  const cells = [];
  const cities = [];

  for (let r = 0; r < rows; r++) {
    const tokens = maskRows[r].trim().split(/\s+/);
    const rTokens = reliefRows[r].trim().split(/\s+/);
    if (tokens.length > cols) cols = tokens.length;
    for (let c = 0; c < tokens.length; c++) {
      const ch = tokens[c];
      if (ch === ".") continue;
      const relief = Number(rTokens[c]) || 0;
      const cityDef = Object.hasOwn(CITY_DEFS, ch) ? CITY_DEFS[ch] : null;
      const city = cityDef ? Object.freeze({ ...cityDef, c, r }) : null;
      if (city) cities.push(city);
      cells.push(Object.freeze({ c, r, relief, city }));
    }
  }

  const borderLand = [];
  if (Array.isArray(borderMaskRows)) {
    for (let r = 0; r < borderMaskRows.length; r++) {
      const tokens = borderMaskRows[r].trim().split(/\s+/);
      for (let c = 0; c < tokens.length; c++) {
        if (tokens[c] === "B") borderLand.push(Object.freeze({ c, r }));
      }
    }
  }

  return Object.freeze({
    abbr,
    name,
    cols,
    rows,
    count: cells.length,
    orientation: "pointy-top",
    offset: "odd-r",
    caption: AKHI_CAPTION,
    mask: maskRows,
    cells: Object.freeze(cells),
    cities: Object.freeze(cities),
    borderLand: Object.freeze(borderLand),
  });
}

export const AK_HEX_GRID = parseGrid("AK", "Alaska", AK_MASK, AK_RELIEF, AK_BORDER_MASK);
export const HI_HEX_GRID = parseGrid("HI", "Hawaii", HI_MASK, HI_RELIEF, null);
export const AKHI_HEX_GRIDS = Object.freeze({
  AK: AK_HEX_GRID,
  HI: HI_HEX_GRID,
});

/**
 * Compute terrain/archipelago housing supply constraint `phi_geo` in [0, 1] directly
 * from a schematic odd-r hex inset grid's 1-ring coastal/ocean water fraction and
 * discrete relief metadata, weighted by registered PARAMS_V3 housing_geo_* weights.
 *
 * @param {typeof AK_HEX_GRID} grid
 * @param {{ water?: number, steep?: number }|null} [weights]
 * @returns {number}
 */
export function computeInsetGeoConstraint(grid, weights = null) {
  if (!grid || !Array.isArray(grid.cells) || grid.cells.length === 0) return 0;

  const wWater = typeof weights?.water === "number"
    ? weights.water
    : PARAMS_V3.housing_geo_water_wt.value;
  const wSteep = typeof weights?.steep === "number"
    ? weights.steep
    : PARAMS_V3.housing_geo_steep_wt.value;

  const landSet = new Set();
  const ringSet = new Set();
  let steepSum = 0;

  for (let i = 0; i < grid.cells.length; i++) {
    const cell = grid.cells[i];
    const key = `${cell.c},${cell.r}`;
    landSet.add(key);
    ringSet.add(key);
    const relief = cell.relief || 0;
    steepSum += relief >= 2 ? 1 : relief === 1 ? 1 / 2 : 0;
  }

  const borderSet = new Set();
  if (Array.isArray(grid.borderLand)) {
    for (let i = 0; i < grid.borderLand.length; i++) {
      const b = grid.borderLand[i];
      borderSet.add(`${b.c},${b.r}`);
    }
  }

  for (let i = 0; i < grid.cells.length; i++) {
    const cell = grid.cells[i];
    const dirs = HEX_NEIGHBOURS[cell.r & 1];
    for (let d = 0; d < dirs.length; d++) {
      const [dc, dr] = dirs[d];
      ringSet.add(`${cell.c + dc},${cell.r + dr}`);
    }
  }

  let waterCount = 0;
  for (const key of ringSet) {
    if (!landSet.has(key) && !borderSet.has(key)) waterCount++;
  }

  const fracWater = ringSet.size > 0 ? waterCount / ringSet.size : 0;
  const fracSteep = steepSum / grid.cells.length;
  const raw = wWater * fracWater + wSteep * fracSteep;
  return raw < 0 ? 0 : raw > 1 ? 1 : raw;
}
