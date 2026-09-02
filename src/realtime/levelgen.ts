/**
 * Server-side level generation for co-op rooms (DESIGN.md §8.2).
 *
 * The authoritative sim OWNS generation: the room builds the site once and
 * sends the full block spec to every client, so there is no client/server
 * divergence to worry about. This is a faithful port of the frontend
 * generator (blaster-app src/components/game/levels.ts) minus three.js —
 * color variance is done with a small hex helper instead of THREE.Color.
 */

export type BlockSpec = {
  p: [number, number, number];
  h: [number, number, number];
  c: string;
  keep?: boolean;
};

export type CoopLevelSpec = {
  level: number;
  district: string;
  arena: number;
  blocks: BlockSpec[];
  structures: number;
  timeLimit: number;
  par: number;
  seed: number;
  protectedCount: number;
  clearable: number;
  world: DistrictLite["world"];
};

type ArchetypeKind =
  | "containers"
  | "pallets"
  | "silo"
  | "wall"
  | "deck"
  | "chimney"
  | "brickrise"
  | "skyscraper"
  | "vessels"
  | "piperack"
  | "invert";

type DistrictLite = {
  slug: string;
  order: number;
  startLevel: number;
  heightBias: number;
  palette: string[];
  archetypes: Array<{ kind: ArchetypeKind; w: number }>;
  world: {
    bg: string;
    fog: string;
    fogNear: number;
    fogFar: number;
    ground: string;
    skyline: string;
    skylineHeight: number;
  };
};

/** District data the sim needs (mirrors blaster-app districts.ts). */
export const DISTRICTS: Record<string, DistrictLite> = {
  yards: {
    slug: "yards",
    order: 0,
    startLevel: 1,
    heightBias: 0.8,
    palette: ["#9a5a34", "#6f7a8a", "#7d6f57", "#a04a2e", "#5b6b7a", "#8a8f98"],
    archetypes: [
      { kind: "containers", w: 4 },
      { kind: "pallets", w: 3 },
      { kind: "silo", w: 2 },
      { kind: "wall", w: 2 },
    ],
    world: {
      bg: "#100c08",
      fog: "#241407",
      fogNear: 34,
      fogFar: 110,
      ground: "#3a3128",
      skyline: "#1c1005",
      skylineHeight: 0.55,
    },
  },
  "slab-fields": {
    slug: "slab-fields",
    order: 1,
    startLevel: 4,
    heightBias: 1.0,
    palette: ["#8a8f98", "#767c85", "#9aa0a8", "#6d7076", "#84796a"],
    archetypes: [
      { kind: "deck", w: 5 },
      { kind: "wall", w: 2 },
      { kind: "containers", w: 1 },
      { kind: "pallets", w: 1 },
    ],
    world: {
      bg: "#0b0d0f",
      fog: "#20242a",
      fogNear: 30,
      fogFar: 105,
      ground: "#33373c",
      skyline: "#14171b",
      skylineHeight: 0.8,
    },
  },
  stacks: {
    slug: "stacks",
    order: 2,
    startLevel: 9,
    heightBias: 1.35,
    palette: ["#7d4a30", "#8a5a34", "#6b3c28", "#96603a", "#585048"],
    archetypes: [
      { kind: "brickrise", w: 4 },
      { kind: "chimney", w: 3 },
      { kind: "wall", w: 2 },
      { kind: "vessels", w: 1 },
    ],
    world: {
      bg: "#120c06",
      fog: "#33200c",
      fogNear: 26,
      fogFar: 95,
      ground: "#33241a",
      skyline: "#190e05",
      skylineHeight: 1.3,
    },
  },
  spires: {
    slug: "spires",
    order: 3,
    startLevel: 16,
    heightBias: 1.8,
    palette: ["#5b7585", "#6e8a9c", "#48586a", "#7f98a8", "#3d4d5c"],
    archetypes: [
      { kind: "skyscraper", w: 5 },
      { kind: "deck", w: 2 },
      { kind: "containers", w: 1 },
    ],
    world: {
      bg: "#0a0d14",
      fog: "#1a2030",
      fogNear: 28,
      fogFar: 120,
      ground: "#23262e",
      skyline: "#101420",
      skylineHeight: 3.0,
    },
  },
  underworks: {
    slug: "underworks",
    order: 4,
    startLevel: 26,
    heightBias: 1.5,
    palette: ["#2e4a52", "#3f6b74", "#24343c", "#565e60", "#7a3a30"],
    archetypes: [
      { kind: "invert", w: 3 },
      { kind: "piperack", w: 3 },
      { kind: "vessels", w: 3 },
      { kind: "chimney", w: 1 },
    ],
    world: {
      bg: "#04070a",
      fog: "#08131a",
      fogNear: 18,
      fogFar: 80,
      ground: "#131a1e",
      skyline: "#060c10",
      skylineHeight: 2.2,
    },
  },
};

const MAX_BODIES = 320; // slightly tighter than solo — the sim is shared

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hashSlug(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Lightness-jitter a hex color (stand-in for THREE.Color.offsetHSL). */
function jitter(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v + amt * 255)));
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

function pick(colors: string[], r: () => number, v = 0.1) {
  return jitter(colors[Math.floor(r() * colors.length)]!, (r() - 0.5) * v);
}

type Builder = (
  cx: number,
  cz: number,
  r: () => number,
  hF: number,
  colors: string[],
  out: BlockSpec[]
) => number;

const GAP = 0.015;

const containers: Builder = (cx, cz, r, hF, colors, out) => {
  const cols = 1 + Math.floor(r() * 2);
  const tiers = Math.max(2, Math.round((2 + r() * 3) * hF));
  const h: [number, number, number] = [1.05, 0.42, 0.45];
  const rot = r() < 0.5;
  for (let c = 0; c < cols; c++) {
    for (let t = 0; t < tiers; t++) {
      const jx = (r() - 0.5) * 0.1;
      const ox = (c - (cols - 1) / 2) * (h[2] * 2 + 0.12);
      out.push({
        p: rot
          ? [cx + ox + jx, h[1] + t * (h[1] * 2 + GAP), cz + jx]
          : [cx + jx, h[1] + t * (h[1] * 2 + GAP), cz + ox + jx],
        h: rot ? [h[2], h[1], h[0]] : [h[0], h[1], h[2]],
        c: pick(colors, r, 0.16),
      });
    }
  }
  return 1.6;
};

const pallets: Builder = (cx, cz, r, hF, colors, out) => {
  const tiers = Math.max(3, Math.round((3 + r() * 2) * hF));
  const s = 0.32;
  for (let gx = 0; gx < 2; gx++) {
    for (let gz = 0; gz < 2; gz++) {
      for (let t = 0; t < tiers; t++) {
        out.push({
          p: [
            cx + (gx - 0.5) * (s * 2 + 0.05) + (r() - 0.5) * 0.06,
            s + t * (s * 2 + GAP),
            cz + (gz - 0.5) * (s * 2 + 0.05) + (r() - 0.5) * 0.06,
          ],
          h: [s, s, s],
          c: pick(colors, r),
        });
      }
    }
  }
  return 1.2;
};

const silo: Builder = (cx, cz, r, hF, colors, out) => {
  const tiers = Math.max(2, Math.round(2 * hF));
  const c = pick(colors, r, 0.06);
  for (let t = 0; t < tiers; t++) {
    out.push({ p: [cx, 0.85 + t * (1.7 + GAP), cz], h: [0.78, 0.85, 0.78], c });
  }
  return 1.3;
};

const wall: Builder = (cx, cz, r, hF, colors, out) => {
  const len = 4 + Math.floor(r() * 4);
  const courses = Math.max(2, Math.round(2 * hF) + (r() < 0.4 ? 1 : 0));
  const w = 0.48;
  const hy = 0.62;
  const c = pick(colors, r, 0.08);
  for (let k = 0; k < courses; k++) {
    const n = k % 2 === 0 ? len : len - 1;
    const off = k % 2 === 0 ? 0 : w;
    for (let i = 0; i < n; i++) {
      out.push({
        p: [cx + (i - n / 2) * w * 2 + off, hy + k * (hy * 2 + GAP), cz],
        h: [w, hy, w * 0.8],
        c,
      });
    }
  }
  return len * w + 0.6;
};

const deck: Builder = (cx, cz, r, hF, colors, out) => {
  const floors = Math.max(1, Math.round((1 + r() * 1.6) * hF));
  const w = 1.65;
  const d = 1.25;
  const colH = 0.72;
  const slabH = 0.11;
  const floorH = colH * 2 + slabH * 2 + GAP * 2;
  const cCol = pick(colors, r, 0.05);
  const cSlab = pick(colors, r, 0.05);
  for (let f = 0; f < floors; f++) {
    const y0 = f * floorH;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        out.push({
          p: [cx + sx * w, y0 + colH, cz + sz * d],
          h: [0.17, colH, 0.17],
          c: cCol,
        });
      }
    }
    out.push({
      p: [cx, y0 + colH * 2 + slabH + GAP, cz],
      h: [w + 0.34, slabH, d + 0.34],
      c: cSlab,
    });
  }
  return Math.hypot(w, d) + 0.8;
};

const chimney: Builder = (cx, cz, r, hF, colors, out) => {
  const segs = Math.max(5, Math.round((6 + r() * 4) * hF));
  const c = pick(colors, r, 0.06);
  for (let t = 0; t < segs; t++) {
    const taper = 0.34 - (t / segs) * 0.08;
    out.push({ p: [cx, 0.5 + t * (1.0 + GAP), cz], h: [taper, 0.5, taper], c });
  }
  return 1.0;
};

const brickrise: Builder = (cx, cz, r, hF, colors, out) => {
  const floors = Math.max(2, Math.round((2.4 + r() * 2) * hF));
  const w = 1.1;
  const d = 0.9;
  const bh = 0.55;
  const slabH = 0.09;
  const floorH = bh * 2 + slabH * 2 + GAP * 2;
  const cB = pick(colors, r, 0.08);
  const cS = pick(colors, r, 0.05);
  for (let f = 0; f < floors; f++) {
    const y0 = f * floorH;
    for (const sx of [-1, 1]) {
      out.push({
        p: [cx + sx * w * 0.55, y0 + bh, cz],
        h: [w * 0.45, bh, d],
        c: cB,
      });
    }
    out.push({
      p: [cx, y0 + bh * 2 + slabH + GAP, cz],
      h: [w + 0.2, slabH, d + 0.2],
      c: cS,
    });
  }
  return Math.hypot(w, d) + 0.7;
};

const skyscraper: Builder = (cx, cz, r, hF, colors, out) => {
  const floors = Math.max(3, Math.round((3 + r() * 2.4) * hF));
  const w = 1.5;
  const d = 1.25;
  const colH = 0.62;
  const slabH = 0.1;
  const floorH = colH * 2 + slabH * 2 + GAP * 2;
  const cCol = pick(colors, r, 0.04);
  const cCore = pick(colors, r, 0.04);
  const cSlab = pick(colors, r, 0.06);
  for (let f = 0; f < floors; f++) {
    const y0 = f * floorH;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        out.push({
          p: [cx + sx * w, y0 + colH, cz + sz * d],
          h: [0.15, colH, 0.15],
          c: cCol,
        });
      }
    }
    out.push({ p: [cx, y0 + colH, cz], h: [0.3, colH, 0.3], c: cCore });
    out.push({
      p: [cx, y0 + colH * 2 + slabH + GAP, cz],
      h: [w + 0.3, slabH, d + 0.3],
      c: cSlab,
    });
  }
  return Math.hypot(w, d) + 0.9;
};

const vessels: Builder = (cx, cz, r, hF, colors, out) => {
  const layers = Math.max(2, Math.round(2 * hF));
  let y = 0;
  for (let l = 0; l < layers; l++) {
    const n = 3 - Math.min(l, 2) + Math.floor(r() * 2);
    const s = 0.42 + r() * 0.22;
    for (let k = 0; k < n; k++) {
      out.push({
        p: [
          cx + (r() - 0.5) * 1.4 * (1 - l * 0.25),
          y + s,
          cz + (r() - 0.5) * 1.4 * (1 - l * 0.25),
        ],
        h: [s, s, s],
        c: pick(colors, r, 0.12),
      });
    }
    y += s * 2 + GAP;
  }
  return 1.5;
};

const piperack: Builder = (cx, cz, r, hF, colors, out) => {
  const L = 2.2 + r() * 1.2;
  const postH = 0.75 * Math.max(1, hF * 0.85);
  const cP = pick(colors, r, 0.05);
  const cPipe = pick(colors, r, 0.1);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push({
        p: [cx + sx * L, postH, cz + sz * 0.55],
        h: [0.13, postH, 0.13],
        c: cP,
      });
    }
  }
  for (const sz of [-1, 1]) {
    out.push({
      p: [cx, postH * 2 + 0.1 + GAP, cz + sz * 0.55],
      h: [L + 0.25, 0.1, 0.13],
      c: cP,
    });
  }
  const pipes = 2 + Math.floor(r() * 3);
  for (let k = 0; k < pipes; k++) {
    out.push({
      p: [
        cx,
        postH * 2 + 0.2 + 0.16 + GAP * 2,
        cz + (k - (pipes - 1) / 2) * 0.38,
      ],
      h: [L + 0.4, 0.16, 0.16],
      c: cPipe,
    });
  }
  return L + 0.8;
};

const invert: Builder = (cx, cz, r, hF, colors, out) => {
  const tiers = Math.max(3, Math.round(3 * Math.min(hF, 1.6)));
  const th = 0.34;
  const c = pick(colors, r, 0.08);
  for (let t = 0; t < tiers; t++) {
    const w = 0.45 + t * 0.42;
    out.push({ p: [cx, th + t * (th * 2 + GAP), cz], h: [w, th, w], c });
  }
  return 0.45 + tiers * 0.42 + 0.5;
};

const BUILDERS: Record<ArchetypeKind, Builder> = {
  containers,
  pallets,
  silo,
  wall,
  deck,
  chimney,
  brickrise,
  skyscraper,
  vessels,
  piperack,
  invert,
};

function pressure(level: number) {
  return 0.62 + 0.53 * Math.exp(-(level - 1) / 9);
}

export function buildCoopLevel(
  level: number,
  districtSlug: string,
  attemptSeed = 0
): CoopLevelSpec {
  const district: DistrictLite = (DISTRICTS[districtSlug] ?? DISTRICTS["yards"])!;
  const seed =
    level * 9301 + hashSlug(district.slug) * 131 + attemptSeed * 7793 + 49297;
  const r = rng(seed);

  const local = Math.max(0, level - district.startLevel);
  const arena = Math.min(44, 20 + level * 0.9 + district.order * 1.2);
  const structures = Math.min(24, 4 + Math.round(2.1 * Math.sqrt(level * 2.2)));
  const hFactor =
    district.heightBias * (1 + Math.min(2.0, local * 0.06 + level * 0.02));

  const totalW = district.archetypes.reduce((a, b) => a + b.w, 0);
  const pickKind = (): ArchetypeKind => {
    let t = r() * totalW;
    for (const a of district.archetypes) {
      t -= a.w;
      if (t <= 0) return a.kind;
    }
    return district.archetypes[0]!.kind;
  };

  const blocks: BlockSpec[] = [];
  const placed: Array<{ x: number; z: number; rad: number }> = [];
  const spawnZ = arena - 5;

  for (let s = 0; s < structures && blocks.length < MAX_BODIES; s++) {
    const kind = pickKind();
    let cx = 0;
    let cz = 0;
    let ok = false;
    for (let tries = 0; tries < 50 && !ok; tries++) {
      cx = (r() * 2 - 1) * (arena - 5);
      cz = (r() * 2 - 1) * (arena - 5) - 2;
      if (Math.hypot(cx, cz - spawnZ) < 9) continue;
      ok = placed.every((p) => Math.hypot(cx - p.x, cz - p.z) > p.rad + 3.2);
    }
    if (!ok) continue;
    const before = blocks.length;
    const rad = BUILDERS[kind](cx, cz, r, hFactor, district.palette, blocks);
    if (blocks.length > MAX_BODIES) {
      blocks.length = before;
      break;
    }
    const hazardEligible =
      district.order >= 3 && level >= district.startLevel + 1 && s > 0;
    if (hazardEligible && r() < 0.16 && blocks.length - before <= 14) {
      for (let i = before; i < blocks.length; i++) {
        blocks[i]!.keep = true;
        blocks[i]!.c = "#dff3ff";
      }
    }
    placed.push({ x: cx, z: cz, rad });
  }

  const protectedCount = blocks.filter((b) => b.keep).length;
  const clearable = blocks.length - protectedCount;

  const p = pressure(level);
  const timeLimit = Math.max(
    20,
    Math.round((10 + placed.length * 3.4 + clearable * 0.16) * p)
  );
  const par = Math.max(12, Math.round(timeLimit * 0.55));

  return {
    level,
    district: district.slug,
    arena,
    blocks,
    structures: placed.length,
    timeLimit,
    par,
    seed,
    protectedCount,
    clearable,
    world: district.world,
  };
}
