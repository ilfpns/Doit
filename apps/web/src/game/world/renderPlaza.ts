import Phaser from 'phaser';
import { UNIT as U, boxPolys, depthOf, fillPolys, shade, type Poly, type Pt } from '../iso';
import { bakeStatic, markStatic } from '../bake';
import { GlowLayer } from './glow';
import { PLAZA_CAFES, type CafeMap, type Furniture } from './cafe';
import { useAuthStore } from '../../stores/auth';
import { turntablePolys } from '../Turntable';
import { Sparks } from './fireworks';

/**
 * 광장: 반 카페 넷(건물)이 뒤를 둘러싸고, 가운데 크리스마스 트리, 벤치, 가로등, 눈 쌓인 돌바닥, 내리는 눈.
 * 카페 건물은 뒷벽 평면 뒤로 부피가 있는 건물(지붕·옆면·튀어나온 차양/간판)이고,
 * 그 뒤로 밤의 도시 스카이라인이 여러 겹(멀수록 흐릿하게) 깔린다.
 * 정적인 건 전부 구워 두고, 트리 전구 반짝임과 눈만 매 프레임 그린다.
 */

const P = (x: number, y: number, z = 0): Pt => [x - y, (x + y) / 2 - z];
const box = (out: Poly[], x: number, y: number, z: number, w: number, d: number, h: number, color: number, faces?: Parameters<typeof boxPolys>[7]) =>
  out.push(...boxPolys(x, y, z, w, d, h, color, faces));
const add = (scene: Phaser.Scene, polys: Poly[], depth: number) => {
  const g = markStatic(scene.add.graphics());
  fillPolys(g, polys);
  return g.setDepth(depth);
};

const hash = (a: number, b: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
/** 두 색 섞기 (t=0 → a, t=1 → b) */
const mix = (a: number, b: number, t: number) => {
  const m = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
};

// ── 벽 기준 좌표계 ──
// 뒷벽 두 개를 같은 코드로 그리려고 (u, v, z) 좌표를 쓴다.
//  u: 벽을 따라가는 방향 (row0 → +x, col0 → +y). 클수록 카메라 쪽.
//  v: 벽 뒤로 들어가는 깊이 (row0 → -y, col0 → -x). 음수면 광장 쪽으로 튀어나온 것.
// 보이는 면: 정면(v 가 작은 쪽, 광장을 보는 면), 끝면(u 가 큰 쪽), 윗면.
type Side = 'row0' | 'col0';
const wp = (s: Side, u: number, v: number, z: number): Pt => (s === 'row0' ? P(u, -v, z) : P(-v, u, z));
/** 벽 좌표계 상자: u∈[u0, u0+wu], v∈[v0, v0+dv], z∈[z, z+h] */
const sbox = (
  out: Poly[],
  s: Side,
  u0: number,
  v0: number,
  z: number,
  wu: number,
  dv: number,
  h: number,
  color: number,
  f: { top?: boolean; front?: boolean; end?: boolean } = {},
) => {
  const front = f.front ?? true;
  const end = f.end ?? true;
  const top = f.top ?? true;
  if (s === 'row0') box(out, u0, -(v0 + dv), z, wu, dv, h, color, { top, left: front, right: end });
  else box(out, -(v0 + dv), u0, z, dv, wu, h, color, { top, left: end, right: front });
};
type Shade = { colors?: number[]; alpha?: number | number[] };
/** 정면과 나란한 면 (v 고정) */
const qv = (s: Side, u0: number, u1: number, v: number, z0: number, z1: number, color: number, o: Shade = {}): Poly => ({
  color,
  ...o,
  pts: [wp(s, u0, v, z0), wp(s, u1, v, z0), wp(s, u1, v, z1), wp(s, u0, v, z1)],
});
/** 끝면과 나란한 면 (u 고정) */
const qu = (s: Side, u: number, v0: number, v1: number, z0: number, z1: number, color: number, o: Shade = {}): Poly => ({
  color,
  ...o,
  pts: [wp(s, u, v0, z0), wp(s, u, v1, z0), wp(s, u, v1, z1), wp(s, u, v0, z1)],
});
/** 수평면 (z 고정) */
const qz = (s: Side, u0: number, u1: number, v0: number, v1: number, z: number, color: number, o: Shade = {}): Poly => ({
  color,
  ...o,
  pts: [wp(s, u0, v0, z), wp(s, u1, v0, z), wp(s, u1, v1, z), wp(s, u0, v1, z)],
});
/** 아래→위 세로 그라디언트 색 (qv/qu 꼭짓점 순서용) */
const vgrad = (bottom: number, top: number) => ({ colors: [bottom, bottom, top, top] });
/** 빛을 +y 쪽에서 받는다: row0 정면/col0 끝면은 밝고, row0 끝면/col0 정면은 어둡다 */
const lit = (s: Side, face: 'front' | 'end', c: number) => ((s === 'row0') === (face === 'front') ? c : shade(c, -0.26));

const SNOW = 0xe9eff3;
const SNOW_SH = 0xc9d3dc;
const IRON = 0x2c2530;
/** 골목 깊이 (뒷벽 평면에서 골목 안쪽 벽까지) */
const ALLEY = 80;
/** 스카이라인 꼭대기 한계 (화면 위로 너무 올라가지 않게) */
const SKY_TOP = P(0, 0, 262)[1];

/** 반마다 건물 벽 색 */
const FACADE: Record<string, { wall: number; trim: number; awning: number }> = {
  'cafe-2-1': { wall: 0xb5683f, trim: 0x6e3f27, awning: 0x2f5d4a },
  'cafe-2-2': { wall: 0x3f7f7a, trim: 0x24504c, awning: 0xc9a04a },
  'cafe-2-3': { wall: 0xc9a04a, trim: 0x7a5a24, awning: 0x9a3a2e },
  'cafe-2-4': { wall: 0x34466e, trim: 0x1f2b48, awning: 0xd9cbb0 },
};
/** 반마다 건물 높이·깊이 (조금씩 달라야 입체감이 산다) */
const BLDG: Record<string, { h: number; depth: number }> = {
  'cafe-2-1': { h: 192, depth: 128 },
  'cafe-2-2': { h: 214, depth: 144 },
  'cafe-2-3': { h: 184, depth: 112 },
  'cafe-2-4': { h: 202, depth: 136 },
};

/** 스카이라인 높이 계산용: 앞쪽 건물들의 부피 */
interface Solid {
  s: Side;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  h: number;
}

type Glow = GlowLayer;

export function renderPlaza(scene: Phaser.Scene, map: CafeMap): GlowLayer {
  const glow = new GlowLayer(scene, 1e6);
  const W = map.cols * U;
  const D = map.rows * U;

  // ── 바닥: 돌 포장 + 군데군데 눈 ──
  const ground: Poly[] = [];
  for (let r = 0; r < map.rows; r++)
    for (let c = 0; c < map.cols; c++) {
      const v = hash(c, r);
      const col = shade(0x6f6a66, (v - 0.5) * 0.12);
      ground.push({ color: col, pts: [P(c * U + 0.6, r * U + 0.6), P((c + 1) * U - 0.6, r * U + 0.6), P((c + 1) * U - 0.6, (r + 1) * U - 0.6), P(c * U + 0.6, (r + 1) * U - 0.6)] });
      if (v > 0.55) {
        // 눈 무더기 (가장자리일수록 많이)
        const edge = Math.min(c, r, map.cols - 1 - c, map.rows - 1 - r) < 2 ? 1 : 0.6;
        const s = U * (0.3 + hash(r, c) * 0.4) * edge;
        const ox = c * U + hash(c + 7, r) * (U - s);
        const oy = r * U + hash(c, r + 7) * (U - s);
        ground.push({ color: 0xe9eef2, alpha: 0.85, pts: [P(ox, oy), P(ox + s, oy), P(ox + s, oy + s * 0.8), P(ox, oy + s * 0.8)] });
      }
    }
  // 바닥 틈(줄눈) 색: 전체 바닥 밑에 어두운 판
  add(scene, [{ color: 0x3e3a38, pts: [P(0, 0), P(W, 0), P(W, D), P(0, D)] }], -1e7 - 1);
  add(scene, ground, -1e7);

  // ── 뒤쪽 건물들 (앞에서 뒤 순서가 맞게 하나씩 그래픽으로) ──
  // 순서: 모서리 건물 → row0 쪽 u 오름차순 → col0 쪽 u 오름차순. (row0 쪽은 화면 오른쪽, col0 쪽은 왼쪽이라 서로 겹치지 않는다)
  const solids: Solid[] = [];
  let order = 0;
  const layer = (polys: Poly[]) => add(scene, polys, -1e7 + 1 + order++ * 0.01);
  const signs: { x: number; y: number; text: string; color: string; cafe: string }[] = [];

  // 모서리 건물: 두 뒷벽이 만나는 곳을 채우는 조금 높은 벽돌 건물
  {
    const out: Poly[] = [];
    plainBuilding(out, 'row0', -80, 0, 0, 80, 198, 0x5b3f37, 0x3a2a25, 11, true);
    solids.push({ s: 'row0', u0: -80, u1: 0, v0: 0, v1: 80, h: 206 });
    layer(out);
  }

  for (const side of ['row0', 'col0'] as const) {
    const len = side === 'row0' ? W : D;
    const cafes = PLAZA_CAFES.filter((c) => c.side === side).sort((a, b) => a.span[0] - b.span[0]);
    let prev = 0;
    let k = 0;
    for (const cf of cafes) {
      const [a, b] = [cf.span[0] * U, cf.span[1] * U];
      if (a - prev > 1) {
        const hA = 116 + hash(k, side === 'row0' ? 3 : 4) * 18;
        layer(alley(side, prev, a, hA, k, glow));
        solids.push({ s: side, u0: prev, u1: a, v0: ALLEY, v1: ALLEY + 10, h: hA });
        k++;
      }
      const spec = BLDG[cf.cafe] ?? { h: 190, depth: 128 };
      layer(cafeBuilding(cf, spec, glow, signs));
      solids.push({ s: side, u0: a - 2, u1: b + 2, v0: -3, v1: spec.depth, h: spec.h + 8 });
      prev = b;
    }
    if (len - prev > 1) {
      const hA = 120;
      layer(alley(side, prev, len, hA, k, glow));
      solids.push({ s: side, u0: prev, u1: len, v0: ALLEY, v1: ALLEY + 10, h: hA });
    }
    // 광장 밖 이웃 건물 (화면 가장자리): 앞에 좁은 길, 뒤로 높은 건물
    {
      const out: Poly[] = [];
      out.push(qz(side, len, len + 320, 0, 56, 0, 0x2f2b2b, { colors: [0x3a3534, 0x3a3534, 0x24201f, 0x24201f] }));
      out.push(qz(side, len + 6, len + 90, 6, 30, 0.2, SNOW, { alpha: 0.55 }));
      const nh = side === 'row0' ? 236 : 226;
      plainBuilding(out, side, len, len + 280, 56, 220, nh, 0x3c3033, 0x272022, side === 'row0' ? 21 : 22, true);
      solids.push({ s: side, u0: len, u1: len + 280, v0: 56, v1: 220, h: nh + 8 });
      layer(out);
    }
  }
  plazaSigns.clear();
  for (const s of signs)
    plazaSigns.set(
      s.cafe,
      scene.add
        .text(s.x, s.y, s.text, { fontFamily: 'Galmuri11, sans-serif', fontSize: '12px', color: s.color, stroke: '#1a120d', strokeThickness: 3, resolution: 2 })
        .setOrigin(0.5)
        .setDepth(-1e7 + 2),
    );

  // ── 하늘 + 스카이라인 ──
  renderSkyline(scene, solids);

  // ── 가구 ──
  for (const f of map.furniture) renderPiece(scene, f, glow);

  // ── 트리 전구 반짝임 + 내리는 눈 (매 프레임) ──
  const tree = map.furniture.find((f) => f.kind === 'tree');
  if (tree) {
    twinkle(scene, tree);
    newYearCountdown(scene, tree);
  }
  renderStreets(scene, map, glow);
  snowfall(scene, map);
  bakeStatic(scene, `floor${map.floor}`);
  return glow;
}

/** 지붕: 처마(코니스) + 눈 덮인 지붕면 + 난간 + 옥상 물건들 */
function roof(out: Poly[], s: Side, u0: number, u1: number, depth: number, H: number, trim: number, seed: number, front = -3) {
  const wu = u1 - u0;
  // 처마 판: 정면으로 조금 튀어나온다
  sbox(out, s, u0 - 2, front, H - 8, wu + 4, depth - front, 8, trim, { top: false });
  // 처마 밑 그늘 줄
  out.push(qv(s, u0 - 2, u1 + 2, front - 0.1, H - 8, H - 6.5, shade(trim, -0.35)));
  // 지붕면: 눈 (뒤로 갈수록 살짝 어둡게)
  out.push(qz(s, u0 - 2, u1 + 2, front, depth, H, SNOW, { colors: [SNOW, SNOW, SNOW_SH, SNOW_SH] }));
  const pc = shade(trim, -0.12);
  const par = (pu: number, pv: number, w: number, d: number) => {
    sbox(out, s, pu, pv, H, w, d, 6, pc);
    sbox(out, s, pu - 0.3, pv - 0.3, H + 6, w + 0.6, d + 0.6, 1.8, SNOW);
  };
  par(u0 - 2, depth - 3, wu + 4, 3);
  par(u0 - 2, front, 3, depth - front);
  // 옥상 물건 (뒤에서 앞 순서: u - v 오름차순)
  const items: { u: number; v: number; kind: number }[] = [];
  const n = Math.max(2, Math.floor(wu / 70));
  for (let i = 0; i < n; i++) {
    const u = u0 + 14 + ((i + 0.2 + hash(seed, i) * 0.6) / n) * (wu - 40);
    const v = front + 19 + hash(i, seed) * Math.max(1, depth - front - 50);
    items.push({ u, v, kind: Math.floor(hash(seed + i, 9) * 4) });
  }
  items.sort((a, b) => a.u - a.v - (b.u - b.v));
  for (const it of items) {
    const { u, v } = it;
    if (it.kind === 0) {
      // 실외기
      sbox(out, s, u, v, H, 20, 14, 13, 0x8d939b);
      out.push(qv(s, u + 3, u + 17, v - 0.1, H + 3, H + 11, 0x5f656d));
      sbox(out, s, u - 0.4, v - 0.4, H + 13, 20.8, 14.8, 2, SNOW);
    } else if (it.kind === 1) {
      // 굴뚝 + 연기 구멍
      sbox(out, s, u, v, H, 11, 11, 28, 0x6e4a3c);
      sbox(out, s, u - 1, v - 1, H + 28, 13, 13, 3, 0x4a3029);
      sbox(out, s, u - 1.2, v - 1.2, H + 31, 13.4, 13.4, 1.8, SNOW);
    } else if (it.kind === 2) {
      // 물탱크 (다리 + 통 + 뚜껑)
      sbox(out, s, u + 2, v + 2, H, 2, 2, 10, IRON);
      sbox(out, s, u + 14, v + 2, H, 2, 2, 10, IRON);
      sbox(out, s, u + 2, v + 14, H, 2, 2, 10, IRON);
      sbox(out, s, u + 14, v + 14, H, 2, 2, 10, IRON);
      sbox(out, s, u, v, H + 10, 18, 18, 20, 0x7a5638);
      for (const z of [H + 15, H + 24]) out.push(qv(s, u, u + 18, v - 0.1, z, z + 1.2, IRON));
      sbox(out, s, u + 2, v + 2, H + 30, 14, 14, 4, 0x5a3d28);
      sbox(out, s, u + 1.6, v + 1.6, H + 34, 14.8, 14.8, 2.2, SNOW);
    } else {
      // 환기 파이프 둘
      sbox(out, s, u, v, H, 4, 4, 16, 0x7d8188);
      sbox(out, s, u - 1, v - 1, H + 16, 6, 6, 2, 0x5d6168);
      sbox(out, s, u + 9, v + 3, H, 4, 4, 10, 0x7d8188);
      sbox(out, s, u + 8, v + 2, H + 10, 6, 6, 2, 0x5d6168);
      sbox(out, s, u - 1, v - 1, H + 18, 6, 6, 1.2, SNOW);
    }
  }
  par(u1 - 1, front, 3, depth - front);
  par(u0 - 2, front, wu + 4, 3);
}

/** 창문이 격자로 난 평범한 건물 (모서리·이웃 건물) */
function plainBuilding(out: Poly[], s: Side, u0: number, u1: number, v0: number, v1: number, H: number, wall: number, trim: number, seed: number, front: boolean) {
  const fc = lit(s, 'front', wall);
  const ec = lit(s, 'end', wall);
  if (front) out.push(qv(s, u0, u1, v0, 0, H - 8, fc, vgrad(shade(fc, -0.25), fc)));
  out.push(qu(s, u1, v0, v1, 0, H - 8, ec, vgrad(shade(ec, -0.25), ec)));
  // 벽돌 줄눈 (몇 줄만)
  for (let z = 14; z < H - 12; z += 12) {
    if (front) out.push(qv(s, u0, u1, v0 - 0.1, z, z + 0.8, shade(fc, -0.18), { alpha: 0.6 }));
    out.push(qu(s, u1 + 0.1, v0, v1, z, z + 0.8, shade(ec, -0.18), { alpha: 0.6 }));
  }
  const win = (onFront: boolean, a: number, z: number, i: number) => {
    const r = hash(seed * 13 + i, z);
    const glass = r > 0.62 ? (r > 0.9 ? 0xa9c6ff : 0xffc98a) : 0x22242e;
    const fr = shade(trim, -0.1);
    if (onFront) {
      out.push(qv(s, a - 1.5, a + 12.5, v0 - 0.15, z - 1.5, z + 19.5, fr));
      out.push(qv(s, a, a + 11, v0 - 0.3, z, z + 18, glass, r > 0.62 ? vgrad(shade(glass, -0.15), shade(glass, 0.15)) : {}));
      out.push(qv(s, a - 2, a + 13, v0 - 0.4, z - 3, z - 1.5, SNOW, { alpha: 0.85 }));
    } else {
      out.push(qu(s, u1 + 0.15, a - 1.5, a + 12.5, z - 1.5, z + 19.5, fr));
      out.push(qu(s, u1 + 0.3, a, a + 11, z, z + 18, glass, r > 0.62 ? vgrad(shade(glass, -0.15), shade(glass, 0.15)) : {}));
      out.push(qu(s, u1 + 0.4, a - 2, a + 13, z - 3, z - 1.5, SNOW, { alpha: 0.85 }));
    }
  };
  let i = 0;
  for (let z = 26; z < H - 34; z += 30) {
    if (front) for (let a = u0 + 9; a < u1 - 16; a += 24) win(true, a, z, i++);
    for (let a = v0 + 9; a < v1 - 16; a += 24) win(false, a, z, i++);
  }
  roof(out, s, u0, u1, v1, H, trim, seed, v0 - 3);
}

/** 건물 사이 골목: 어두운 바닥 + 안쪽으로 물러난 낮은 벽 */
function alley(s: Side, u0: number, u1: number, hA: number, k: number, glow: Glow): Poly[] {
  const out: Poly[] = [];
  const w = u1 - u0;
  // 바닥: 안쪽일수록 어둡게
  out.push(qz(s, u0, u1, 0, ALLEY, 0, 0x3a3533, { colors: [0x46403d, 0x46403d, 0x221e1d, 0x221e1d] }));
  // 눈 무더기
  for (let i = 0; i < 3; i++) {
    const a = u0 + 4 + hash(k, i + 20) * Math.max(1, w - 24);
    const v = 6 + hash(i + 20, k) * (ALLEY - 30);
    out.push(qz(s, a, a + 14 + hash(i, k) * 8, v, v + 10, 0.3, SNOW, { alpha: 0.7 }));
  }
  // 안쪽 벽 (벽돌)
  const brick = 0x4a3833;
  sbox(out, s, u0, ALLEY, 0, w, 10, hA, brick, { end: false });
  const bc = lit(s, 'front', brick);
  for (let z = 10; z < hA - 4; z += 9) out.push(qv(s, u0, u1, ALLEY - 0.15, z, z + 0.8, shade(bc, -0.3), { alpha: 0.7 }));
  // 벽 아래 그늘
  out.push(qz(s, u0, u1, ALLEY - 12, ALLEY, 0.2, 0x000000, { colors: [0, 0, 0, 0], alpha: [0, 0, 0.35, 0.35] }));
  sbox(out, s, u0 - 0.3, ALLEY - 0.4, hA, w + 0.3, 10.8, 2, SNOW, { end: false });
  if (w >= 60) {
    // 뒷문 + 작은 등
    const m = u0 + w / 2 - 9;
    out.push(qv(s, m - 2, m + 20, ALLEY - 0.2, 0, 48, 0x2a1e1a));
    out.push(qv(s, m, m + 18, ALLEY - 0.3, 0, 46, 0x4a3328));
    out.push(qv(s, m + 13, m + 15, ALLEY - 0.4, 22, 25, 0xc9a050));
    sbox(out, s, m + 6, ALLEY - 5, 54, 6, 5, 4, 0xffe2b0);
    sbox(out, s, m + 5.5, ALLEY - 5.5, 58, 7, 5.5, 1.4, IRON);
    const [gx, gy] = wp(s, m + 9, ALLEY - 3, 54);
    glow.fillStyle(0xffc27a, 0.32).fillEllipse(gx, gy, 30, 30);
    const [fx, fy] = wp(s, m + 9, ALLEY - 14, 0);
    glow.fillStyle(0xffb877, 0.1).fillEllipse(fx, fy, 70, 34);
    // 쓰레기통 + 눈
    const t = u0 + 6;
    sbox(out, s, t, ALLEY - 16, 0, 14, 14, 16, 0x3b4a44);
    sbox(out, s, t - 1, ALLEY - 17, 16, 16, 16, 2, 0x2b3833);
    sbox(out, s, t - 0.5, ALLEY - 16.5, 18, 15, 15, 1.6, SNOW);
    // 나무 상자
    const c = u1 - 22;
    sbox(out, s, c, ALLEY - 14, 0, 16, 12, 12, 0x6a4a32);
    sbox(out, s, c + 2, ALLEY - 12, 12, 11, 9, 9, 0x7a5a3c);
    sbox(out, s, c + 2, ALLEY - 12, 21, 11, 9, 1.4, SNOW);
  }
  // 배수관
  sbox(out, s, u1 - 8, ALLEY - 3, 0, 3, 3, hA, 0x4d4f55);
  return out;
}

/** 반 카페 건물 하나: 부피(옆면·지붕) + 정면 + 튀어나온 장식 */
function cafeBuilding(
  cf: (typeof PLAZA_CAFES)[number],
  spec: { h: number; depth: number },
  glow: Glow,
  signs: { x: number; y: number; text: string; color: string; cafe: string }[],
): Poly[] {
  const out: Poly[] = [];
  const f = FACADE[cf.cafe] ?? FACADE['cafe-2-3']!;
  const s = cf.side;
  const [a, b] = [cf.span[0] * U, cf.span[1] * U];
  const [d0, d1] = [cf.door[0] * U, cf.door[1] * U];
  const H = spec.h;
  const Dp = spec.depth;
  const mid = (a + b) / 2;
  const seed = cf.span[0] * 7 + (s === 'row0' ? 1 : 2);
  // col0 쪽 정면은 빛을 덜 받는다
  const wallF = s === 'col0' ? shade(f.wall, -0.1) : f.wall;
  const trimF = s === 'col0' ? shade(f.trim, -0.1) : f.trim;
  const on = (u0: number, u1: number, z0: number, z1: number, color: number, off = 0.3, o: Shade = {}) => qv(s, u0, u1, -off, z0, z1, color, o);

  // ── 옆면 (골목 쪽 끝) ──
  const endC = lit(s, 'end', f.wall);
  out.push(qu(s, b, 0, Dp, 0, H - 8, endC, vgrad(shade(endC, -0.28), endC)));
  // 옆면 몰딩 + 작은 창 둘
  out.push(qu(s, b + 0.2, 0, Dp, 0, 8, shade(endC, -0.35)));
  for (let i = 0; i < 2; i++) {
    const vv = 26 + i * 44;
    if (vv + 18 > Dp - 6) break;
    const z = 120;
    const r = hash(seed, i + 3);
    out.push(qu(s, b + 0.2, vv - 2, vv + 18, z - 2, z + 26, lit(s, 'end', f.trim)));
    out.push(qu(s, b + 0.4, vv, vv + 16, z, z + 24, r > 0.4 ? 0xffd59a : 0x2a2f3e, r > 0.4 ? vgrad(0xffb877, 0xfff0c8) : {}));
    out.push(qu(s, b + 0.5, vv + 7.3, vv + 8.7, z, z + 24, lit(s, 'end', f.trim)));
    out.push(qu(s, b + 0.6, vv - 3, vv + 19, z - 4, z - 2, SNOW));
  }

  // ── 정면 (광장 쪽 벽, 평면 위 무늬) ──
  out.push(on(a, b, 0, H - 8, wallF));
  out.push(on(a, b, 0, 8, shade(trimF, -0.1), 0.4)); // 걸레받이
  // 큰 창 둘 (불 켜진 카페 안) + 안쪽 펜던트 조명
  const panes: [number, number][] = [];
  if (d0 - a > 40) panes.push([a + 10, d0 - 12]);
  if (b - d1 > 40) panes.push([d1 + 12, b - 10]);
  for (const [p0, p1] of panes) {
    out.push(on(p0 - 3, p1 + 3, 22, 98, trimF, 0.4));
    out.push(on(p0, p1, 26, 94, 0xffd59a, 0.5, { colors: [0xffb877, 0xffb877, 0xfff0c8, 0xfff0c8] }));
    // 펜던트 조명 실루엣
    for (const t of [0.25, 0.75]) {
      const pu = p0 + (p1 - p0) * t;
      out.push(on(pu - 0.4, pu + 0.4, 80, 94, 0x6a4a32, 0.55));
      out.push({ color: 0x4a3328, pts: [wp(s, pu - 5, -0.6, 74), wp(s, pu + 5, -0.6, 74), wp(s, pu + 2, -0.6, 80), wp(s, pu - 2, -0.6, 80)] });
      out.push(on(pu - 2, pu + 2, 72, 74, 0xfff6dc, 0.65));
    }
    out.push(on((p0 + p1) / 2 - 1.2, (p0 + p1) / 2 + 1.2, 26, 94, trimF, 0.7));
    out.push(on(p0, p1, 58, 60.5, trimF, 0.7));
    // 유리 반사 줄
    out.push({ color: 0xffffff, alpha: 0.18, pts: [wp(s, p0 + 6, -0.75, 30), wp(s, p0 + 12, -0.75, 30), wp(s, p0 + 26, -0.75, 90), wp(s, p0 + 20, -0.75, 90)] });
  }
  // 문 (위쪽 유리, 따뜻한 빛)
  out.push(on(d0, d1, 0, 80, 0x5a3b2c, 0.4));
  out.push(on(d0 + 5, d1 - 5, 44, 74, 0xffd59a, 0.5, { colors: [0xffc27a, 0xffc27a, 0xffe7b8, 0xffe7b8] }));
  out.push(on(d0 + 5, d1 - 5, 16, 38, shade(0x5a3b2c, -0.15), 0.5));
  out.push(on(d1 - 9, d1 - 6, 34, 38, 0xd9b25e, 0.6));
  // 크리스마스 리스 (문 위 유리 가운데)
  {
    const cu = (d0 + d1) / 2;
    out.push(on(cu - 6, cu + 6, 52, 64, 0x2f6b45, 0.6));
    out.push(on(cu - 3, cu + 3, 55, 61, 0xffd59a, 0.65, { colors: [0xffc27a, 0xffc27a, 0xffe7b8, 0xffe7b8] }));
    out.push(on(cu - 1.5, cu + 1.5, 49, 53, 0xc8433a, 0.7));
  }
  // 간판 (정면에서 3 튀어나온 판)
  sbox(out, s, mid - 46, -3.5, 124, 92, 3.5, 28, shade(0x2a211c, -0.1));
  out.push(qv(s, mid - 44, mid + 44, -3.6, 126, 150, 0x2a211c));
  out.push(qv(s, mid - 44, mid + 44, -3.7, 126, 127.2, f.awning, { alpha: 0.8 }));
  sbox(out, s, mid - 46.5, -4, 152, 93, 4.5, 1.6, SNOW);
  {
    const [sx, sy] = wp(s, mid, -3.8, 138);
    signs.push({ cafe: cf.cafe, x: sx, y: sy, text: `2학년 ${cf.short}`, color: cf.cafe === useAuthStore.getState().profile?.classId ? '#ffd59a' : '#f1e6d2' });
    glow.fillStyle(0xffd59a, 0.09).fillEllipse(sx, sy - 2, 120, 34);
  }
  // 위층 창 (지붕까지 여유가 있으면)
  const uz0 = 160;
  const uz1 = Math.min(H - 16, uz0 + 26);
  if (uz1 - uz0 >= 16) {
    const n = Math.max(2, Math.floor((b - a) / 44));
    for (let i = 0; i < n; i++) {
      const uc = a + ((i + 0.5) * (b - a)) / n;
      const r = hash(seed, i);
      out.push(on(uc - 9, uc + 9, uz0 - 2, uz1 + 2, trimF, 0.4));
      out.push(on(uc - 7, uc + 7, uz0, uz1, r > 0.45 ? 0xffd59a : 0x2b3346, 0.5, r > 0.45 ? vgrad(0xffb877, 0xffe7b8) : vgrad(0x232a3a, 0x3a4560)));
      if (r <= 0.45) out.push(on(uc - 7, uc - 3, uz0, uz1, 0x6e4a4a, 0.6)); // 커튼
      out.push(on(uc - 0.7, uc + 0.7, uz0, uz1, trimF, 0.6));
      sbox(out, s, uc - 10, -3, uz0 - 5, 20, 3, 3, trimF);
      sbox(out, s, uc - 10, -3, uz0 - 2, 20, 3, 1.2, SNOW, { end: false });
    }
  }

  // ── 지붕 ──
  roof(out, s, a, b, Dp, H, f.trim, seed);

  // ── 튀어나온 장식 (뒤에서 앞으로) ──
  // 배수관 (시작 모서리)
  sbox(out, s, a + 1, -3, 0, 3, 3, H - 8, shade(f.trim, -0.2));
  for (const z of [40, 100, 160]) if (z < H - 12) sbox(out, s, a + 0.5, -3.5, z, 4, 4, 2, shade(f.trim, -0.35));
  // 창틀: 위 상인방 + 아래 창턱 (눈 얹힘)
  for (const [p0, p1] of panes) {
    sbox(out, s, p0 - 5, -3, 98, p1 - p0 + 10, 3, 4, trimF);
    sbox(out, s, p0 - 5, -3, 102, p1 - p0 + 10, 3, 1.2, SNOW);
    sbox(out, s, p0 - 5, -4.5, 18, p1 - p0 + 10, 4.5, 4, trimF);
    sbox(out, s, p0 - 4.5, -4.2, 22, p1 - p0 + 9, 4, 1.2, SNOW);
  }
  // 창 아래 화단
  const [g0, g1] = [a + 8, d0 - 14];
  if (g1 - g0 > 20) {
    sbox(out, s, g0, -10, 0, g1 - g0, 10, 10, f.trim);
    sbox(out, s, g0 + 2, -9, 10, g1 - g0 - 4, 8, 5, 0x3f7a48);
    for (let i = 0; i < 4; i++) {
      const pu = g0 + 6 + (i * (g1 - g0 - 14)) / 3;
      sbox(out, s, pu, -6, 15, 3, 3, 3, i % 2 ? 0xc8433a : 0xf1ece4);
    }
    sbox(out, s, g0 + 2, -9, 15, g1 - g0 - 4, 8, 1.4, SNOW, { end: false });
  }
  // 문 계단 두 칸
  sbox(out, s, d0 - 9, -10, 0, d1 - d0 + 18, 10, 3, 0x8a8580);
  sbox(out, s, d0 - 7, -5, 3, d1 - d0 + 14, 5, 3, 0x9a958f);
  out.push(qz(s, d0 - 9, d0 - 1, -10, -5, 3.1, SNOW, { alpha: 0.8 }));
  // 문틀 (양옆 기둥 + 머리)
  sbox(out, s, d0 - 5, -2.5, 6, 4, 2.5, 80, trimF);
  sbox(out, s, d1 + 1, -2.5, 6, 4, 2.5, 80, trimF);
  sbox(out, s, d0 - 7, -3.5, 84, d1 - d0 + 14, 3.5, 5, trimF);
  sbox(out, s, d0 - 7, -3.5, 89, d1 - d0 + 14, 3.5, 1.2, SNOW);
  // 문 옆 벽등 (양쪽)
  for (const lu of [d0 - 14, d1 + 11]) {
    sbox(out, s, lu, -1, 82, 3, 1, 12, IRON);
    sbox(out, s, lu, -7, 92, 3, 6, 1.5, IRON);
    sbox(out, s, lu - 1, -8, 82, 5, 5, 9, 0xffe2b0);
    sbox(out, s, lu - 1.5, -8.5, 91, 6, 6, 1.5, IRON);
    sbox(out, s, lu - 1.5, -8.5, 92.5, 6, 6, 1, SNOW);
    const [gx, gy] = wp(s, lu + 1.5, -5.5, 86);
    glow.fillStyle(0xffd08a, 0.42).fillEllipse(gx, gy, 24, 24);
    glow.fillStyle(0xffc27a, 0.1).fillEllipse(gx, gy + 6, 64, 60);
  }
  // 차양: 벽에서 앞으로 기울어진 줄무늬 천 + 앞 드림 + 눈
  {
    const aw0 = a + 6;
    const aw1 = b - 6;
    const zt = 118;
    const zb = 104;
    const dv = -18;
    // 끝 쪽 옆판
    out.push({ color: lit(s, 'end', shade(f.awning, -0.25)), pts: [wp(s, aw1, 0, zt), wp(s, aw1, dv, zb), wp(s, aw1, dv, zb - 7), wp(s, aw1, 0, zb - 2)] });
    let i = 0;
    for (let u = aw0; u < aw1; u += 12, i++) {
      const u2 = Math.min(u + 12, aw1);
      const c = i % 2 ? f.awning : 0xf1ece4;
      out.push({ color: shade(c, 0.04), colors: [shade(c, 0.08), shade(c, 0.08), shade(c, -0.12), shade(c, -0.12)], pts: [wp(s, u, 0, zt), wp(s, u2, 0, zt), wp(s, u2, dv, zb), wp(s, u, dv, zb)] });
    }
    // 경사면 위 눈 (위쪽 절반)
    out.push({ color: SNOW, alpha: 0.92, pts: [wp(s, aw0, -0.5, zt + 0.6), wp(s, aw1, -0.5, zt + 0.6), wp(s, aw1, dv * 0.5, (zt + zb) / 2 + 0.6), wp(s, aw0, dv * 0.5, (zt + zb) / 2 + 0.6)] });
    for (let u = aw0; u < aw1 - 8; u += 16) {
      const l = 6 + hash(u, seed) * 6;
      out.push({ color: SNOW, alpha: 0.9, pts: [wp(s, u, dv * 0.5, (zt + zb) / 2 + 0.6), wp(s, u + l, dv * 0.5, (zt + zb) / 2 + 0.6), wp(s, u + l - 2, dv * 0.68, zb + (zt - zb) * 0.32 + 0.6), wp(s, u + 2, dv * 0.68, zb + (zt - zb) * 0.32 + 0.6)] });
    }
    // 앞 드림 (물결 대신 줄무늬 띠)
    i = 0;
    for (let u = aw0; u < aw1; u += 12, i++) {
      const u2 = Math.min(u + 12, aw1);
      const c = shade(i % 2 ? f.awning : 0xf1ece4, -0.08);
      out.push(qv(s, u, u2, dv, zb - 7, zb, lit(s, 'front', c)));
      out.push({ color: lit(s, 'front', c), pts: [wp(s, u, dv, zb - 7), wp(s, u2, dv, zb - 7), wp(s, (u + u2) / 2, dv, zb - 10)] });
    }
    // 차양 밑 빛 (창빛이 천 아래를 비춘다)
    const [lx, ly] = wp(s, mid, -30, 0);
    glow.fillStyle(0xffb877, 0.16).fillEllipse(lx, ly, (b - a) * 1.1, 70);
  }
  // 돌출 간판 (끝 쪽, 벽에 수직으로 걸린 판)
  {
    const ub = b - 16;
    sbox(out, s, ub, -2, 128, 4, 2, 24, IRON);
    sbox(out, s, ub + 0.5, -28, 150, 3, 28, 2, IRON);
    for (const vv of [-8, -22]) sbox(out, s, ub + 1.2, vv, 146, 1, 1, 4, IRON);
    sbox(out, s, ub, -26, 120, 4, 22, 26, f.awning);
    const ue = ub + 4.2;
    const ic = lit(s, 'end', shade(f.awning, -0.25));
    out.push(qu(s, ue, -24.5, -3.5, 121.5, 144.5, ic));
    // 커피잔 그림
    const cup = cf.cafe === 'cafe-2-4' ? 0x34466e : 0xf1ece4;
    out.push(qu(s, ue + 0.1, -19, -10, 126, 134, cup));
    out.push(qu(s, ue + 0.1, -9.5, -7, 128, 132, cup));
    out.push(qu(s, ue + 0.1, -20, -9, 125, 126.2, cup));
    for (const vv of [-17, -13.5]) out.push(qu(s, ue + 0.1, vv, vv + 1, 136, 141, cup, { alpha: 0.75 }));
    sbox(out, s, ub - 0.3, -26.3, 146, 4.6, 22.6, 1.4, SNOW);
  }
  return out;
}

/** 하늘 노을빛 + 별 + 스카이라인 3겹 + 그 사이 안개 */
function renderSkyline(scene: Phaser.Scene, solids: Solid[]) {
  // 앞쪽 건물들의 화면상 윗선 (화면 x → 가장 높은 y). 스카이라인 높이를 여기에 맞춘다
  const X0 = -1100;
  const STEP = 4;
  const N = 600;
  const roofTop = new Float64Array(N).fill(Infinity);
  for (const o of solids)
    for (let u = o.u0; u <= o.u1; u += 4)
      for (let v = o.v0; v <= o.v1; v += 4) {
        const [sx, sy] = wp(o.s, u, v, o.h);
        const i = Math.floor((sx - X0) / STEP);
        if (i >= 0 && i < N && sy < roofTop[i]!) roofTop[i] = sy;
      }
  const roofAt = (sx: number) => {
    const i = Math.floor((sx - X0) / STEP);
    let m = -Infinity;
    // 주변 몇 칸 중 가장 낮은 (= 가장 덜 가리는) 값
    for (let k = i - 2; k <= i + 2; k++) {
      const r = k >= 0 && k < N ? roofTop[k]! : Infinity;
      m = Math.max(m, r === Infinity ? Math.abs(sx) / 2 : r);
    }
    return m;
  };

  // ── 하늘: 지평선 쪽이 희미하게 밝은 밤하늘 + 별 ──
  {
    const sky: Poly[] = [];
    const L = -1100;
    const R = 1300;
    const band = (y0: number, y1: number, c0: number, c1: number, a0: number, a1: number) =>
      sky.push({ color: c0, colors: [c0, c0, c1, c1], alpha: [a0, a0, a1, a1], pts: [[L, y0], [R, y0], [R, y1], [L, y1]] });
    band(-620, -300, 0x1b1622, 0x231d2e, 0, 0.55);
    band(-300, -80, 0x231d2e, 0x4a3442, 0.55, 0.75);
    band(-80, 140, 0x4a3442, 0x3a2833, 0.75, 0);
    for (let i = 0; i < 70; i++) {
      const x = L + hash(i, 31) * (R - L);
      const y = -600 + hash(31, i) * 380;
      const r = 0.6 + hash(i, 32) * 0.9;
      sky.push({ color: hash(i, 33) > 0.8 ? 0xffe8c8 : 0xdfe8ff, alpha: 0.25 + hash(i, 34) * 0.5, pts: [[x - r, y], [x, y - r], [x + r, y], [x, y + r]] });
    }
    add(scene, sky, -1e7 - 8);
  }
  // 안개 띠: 아래쪽(지평선)이 진하고 위로 갈수록 사라진다
  const mist = (depth: number, a: number) =>
    add(
      scene,
      [
        { color: 0x3d3445, colors: [0x3d3445, 0x3d3445, 0x4a3a48, 0x4a3a48], alpha: [0, 0, a, a], pts: [[-1100, -340], [1300, -340], [1300, -60], [-1100, -60]] },
        { color: 0x4a3a48, alpha: [a, a, 0, 0], pts: [[-1100, -60], [1300, -60], [1300, 160], [-1100, 160]] },
      ],
      depth,
    );

  const HAZE = 0x4a4258;
  const GLOWC = 0x5a4048;
  const LAYERS = [
    { R: 250, dMin: 36, dMax: 66, base: 0x23212c, fog: 0.1, off: [40, 110], depth: -1e7 - 2, unlit: 0.68, litP: 0.2, items: true },
    { R: 410, dMin: 40, dMax: 76, base: 0x2a2735, fog: 0.35, off: [80, 150], depth: -1e7 - 4, unlit: 0.8, litP: 0.16, items: true },
    { R: 590, dMin: 44, dMax: 86, base: 0x312d40, fog: 0.6, off: [110, 185], depth: -1e7 - 6, unlit: 1, litP: 0.08, items: false },
  ] as const;

  LAYERS.forEach((Lr, li) => {
    if (li === 2) mist(-1e7 - 5, 0.4);
    if (li === 1) mist(-1e7 - 3, 0.28);
    const polys: Poly[] = [];
    const wall = mix(Lr.base, HAZE, Lr.fog);
    const snow = mix(0x949db0, HAZE, 0.3 + Lr.fog * 0.5);
    const snowSh = mix(0x737b8e, HAZE, 0.35 + Lr.fog * 0.5);
    const winLit = mix(0xffc27a, wall, 0.12 + Lr.fog * 0.55);
    const winCool = mix(0xa9c6ff, wall, 0.2 + Lr.fog * 0.55);
    const winOff = shade(wall, 0.09);
    const item = mix(0x3a3236, HAZE, Lr.fog);
    for (const s of ['row0', 'col0'] as const) {
      const sign = s === 'row0' ? 1 : -1;
      const tEnd = s === 'row0' ? 920 : 780;
      let t = s === 'row0' ? -40 : 0;
      let n = 0;
      while (t < tEnd) {
        n++;
        const hs = li * 1000 + n * 7 + (s === 'row0' ? 0 : 500);
        const wu = 28 + hash(hs, 1) * 52;
        const gap = hash(hs, 2) < 0.35 ? 0 : 3 + hash(hs, 3) * 14;
        const v0 = Lr.R + hash(hs, 4) * 16;
        const dv = Lr.dMin + hash(hs, 5) * (Lr.dMax - Lr.dMin);
        const u0 = t - Lr.R;
        const u1 = u0 + wu;
        t += wu + gap;
        // 화면 x: row0 → u + v, col0 → -(u + v)
        const sxOf = (u: number) => sign * (u + v0);
        const occl = Math.max(roofAt(sxOf(u0)), roofAt(sxOf((u0 + u1) / 2)), roofAt(sxOf(u1)));
        const T = Math.max(SKY_TOP, occl - (Lr.off[0] + hash(hs, 6) * (Lr.off[1] - Lr.off[0])));
        if (occl - T < 10) continue; // 앞 건물에 완전히 가려짐
        // 윗면의 가장 높은 꼭짓점(시작·뒤 모서리)이 화면 y = T 가 되게
        const zTop = (u0 - v0 - dv) / 2 - T;
        // 바닥은 뒷벽 선 바로 위까지 내려 앞 건물 뒤로 숨긴다 (떠 보이지 않게)
        const z0 = -v0 + 10;
        if (zTop - z0 < 40) continue;
        tower(polys, s, u0, u1, v0, v0 + dv, z0, zTop, hs, { wall, snow, snowSh, winLit, winCool, winOff, item, glowC: GLOWC }, Lr, li);
        // 셋백(위로 한 단 더 올린 좁은 몸통)
        if (hash(hs, 7) > 0.6 && wu > 44 && dv > 50) {
          const extra = 14 + hash(hs, 8) * 26;
          if (T - extra > SKY_TOP - 8)
            tower(polys, s, u0 + 8, u1 - 8, v0 + 8, v0 + dv - 8, zTop, zTop + extra, hs + 77, { wall, snow, snowSh, winLit, winCool, winOff, item, glowC: GLOWC }, Lr, li);
        }
      }
    }
    add(scene, polys, Lr.depth);
  });
}

interface TowerPal {
  wall: number;
  snow: number;
  snowSh: number;
  winLit: number;
  winCool: number;
  winOff: number;
  item: number;
  glowC: number;
}

/** 스카이라인 건물 하나 (단순한 상자 + 창 + 지붕 눈 + 옥상 물건) */
function tower(
  out: Poly[],
  s: Side,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  z0: number,
  z1: number,
  hs: number,
  c: TowerPal,
  Lr: { unlit: number; litP: number; items: boolean },
  li: number,
) {
  const fc = lit(s, 'front', c.wall);
  const ec = lit(s, 'end', c.wall);
  const bot = (x: number) => mix(x, c.glowC, 0.45);
  out.push(qv(s, u0, u1, v0, z0, z1, fc, vgrad(bot(fc), fc)));
  out.push(qu(s, u1, v0, v1, z0, z1, ec, vgrad(bot(ec), ec)));
  // 창: 위쪽(보이는 부분)만
  const zMin = Math.max(z0 + 10, z1 - 140);
  const win = (front: boolean, a: number, z: number, k: number) => {
    const r = hash(hs + k, z);
    let col: number;
    if (r > 1 - Lr.litP) col = hash(k, hs) > 0.8 ? c.winCool : c.winLit;
    else if (r > Lr.unlit) col = c.winOff;
    else return;
    if (front) out.push(qv(s, a, a + 4.5, v0 - 0.2, z, z + 7, col));
    else out.push(qu(s, u1 + 0.2, a, a + 4.5, z, z + 7, col));
  };
  let k = 0;
  for (let z = z1 - 16; z > zMin; z -= 13) {
    for (let a = u0 + 4; a < u1 - 6; a += 9) win(true, a, z, k++);
    for (let a = v0 + 4; a < v1 - 6; a += 9) win(false, a, z, k++);
  }
  // 지붕 눈 + 앞 가장자리에 걸친 눈
  out.push(qz(s, u0, u1, v0, v1, z1, c.snow, { colors: [c.snow, c.snow, c.snowSh, c.snowSh] }));
  out.push(qv(s, u0, u1, v0 - 0.25, z1 - 2.2, z1, c.snow));
  out.push(qu(s, u1 + 0.25, v0, v1, z1 - 2.2, z1, shade(c.snow, -0.1)));
  if (!Lr.items) return;
  // 옥상 물건 하나
  const r = hash(hs, 11);
  const cu = u0 + 6 + hash(hs, 12) * Math.max(1, u1 - u0 - 26);
  const cv = v0 + 8 + hash(hs, 13) * Math.max(1, v1 - v0 - 30);
  if (r < 0.3) {
    // 물탱크
    for (const [du, dv] of [
      [2, 2],
      [12, 2],
      [2, 12],
      [12, 12],
    ] as const)
      sbox(out, s, cu + du, cv + dv, z1, 1.6, 1.6, 8, shade(c.item, -0.2));
    sbox(out, s, cu, cv, z1 + 8, 15.6, 15.6, 15, c.item);
    sbox(out, s, cu + 2, cv + 2, z1 + 23, 11.6, 11.6, 3, shade(c.item, -0.15));
    sbox(out, s, cu + 1.8, cv + 1.8, z1 + 26, 12, 12, 1.6, c.snow);
  } else if (r < 0.58) {
    // 안테나 + 빨간 항공등
    const ah = 22 + hash(hs, 14) * 22;
    sbox(out, s, cu, cv, z1, 1.6, 1.6, ah, shade(c.item, -0.25));
    sbox(out, s, cu - 4, cv, z1 + ah * 0.68, 9.6, 1.6, 1.2, shade(c.item, -0.25));
    const [x, y] = wp(s, cu + 0.8, cv + 0.8, z1 + ah + 1);
    const R0 = 5.5;
    const halo: Pt[] = Array.from({ length: 10 }, (_, i) => [x + Math.cos((i / 10) * Math.PI * 2) * R0, y + Math.sin((i / 10) * Math.PI * 2) * R0 * 0.9] as Pt);
    out.push({ color: 0xff5a46, alpha: li === 0 ? 0.22 : 0.14, pts: halo });
    out.push({ color: 0xff6a52, alpha: li === 0 ? 0.95 : 0.7, pts: [[x - 1.3, y - 1.3], [x + 1.3, y - 1.3], [x + 1.3, y + 1.3], [x - 1.3, y + 1.3]] });
  } else if (r < 0.85) {
    // 옥탑 (계단실)
    sbox(out, s, cu, cv, z1, 18, 14, 13, shade(c.wall, 0.05));
    sbox(out, s, cu - 0.4, cv - 0.4, z1 + 13, 18.8, 14.8, 1.6, c.snow);
  }
}

function renderPiece(scene: Phaser.Scene, f: Furniture, glow: GlowLayer) {
  const p: Poly[] = [];
  const x = f.col * U;
  const y = f.row * U;
  switch (f.kind) {
    case 'tree': {
      const cx = x + (f.w * U) / 2;
      const cy = y + (f.d * U) / 2;
      // 눈 둔덕 + 선물 상자
      p.push({ color: 0xeef3f6, pts: [P(x + 4, y + 4), P(x + f.w * U - 4, y + 4), P(x + f.w * U - 4, y + f.d * U - 4), P(x + 4, y + f.d * U - 4)] });
      box(p, cx - 7, cy - 7, 0, 14, 14, 22, 0x5a3b2c);
      const tiers = 6;
      for (let i = 0; i < tiers; i++) {
        const s = 44 - i * 6.5;
        const z = 16 + i * 22;
        box(p, cx - s, cy - s, z, s * 2, s * 2, 24, shade(0x2f6b45, i * 0.03));
        // 눈 얹힌 가장자리
        box(p, cx - s, cy - s, z + 24, s * 2, s * 2, 1.6, 0xe6eef2, { left: false, right: false });
        // 장식 공 (보이는 두 면)
        for (let k = 0; k < 4; k++) {
          const colr = [0xc8433a, 0xe0b84a, 0xd8dde4, 0x3f6fbf][(i + k) % 4]!;
          const t = 0.15 + k * 0.23;
          box(p, cx - s + s * 2 * t, cy + s - 0.5, z + 6 + ((k * 7) % 12), 4.5, 3, 4.5, colr);
          box(p, cx + s - 0.5, cy - s + s * 2 * (1 - t), z + 4 + ((k * 5) % 14), 3, 4.5, 4.5, colr);
        }
      }
      // 별
      const sz = 16 + tiers * 22 + 4;
      box(p, cx - 3, cy - 3, sz, 6, 6, 14, 0xffd24a);
      box(p, cx - 8, cy - 2, sz + 5, 16, 4, 4, 0xffd24a);
      box(p, cx - 2, cy - 8, sz + 5, 4, 16, 4, 0xffd24a);
      const [gx, gy] = P(cx, cy, sz + 8);
      glow.fillStyle(0xffe08a, 0.5).fillEllipse(gx, gy, 46, 46);
      const [bx, by] = P(cx, cy, 60);
      glow.fillStyle(0xffd08a, 0.14).fillEllipse(bx, by, 180, 200);
      // 선물
      const gifts: [number, number, number, number, number, number][] = [
        [cx + 16, cy + 30, 12, 10, 10, 0xc8433a],
        [cx - 30, cy + 34, 14, 12, 8, 0x3f6fbf],
        [cx + 34, cy - 8, 10, 12, 12, 0xe0b84a],
        [cx + 2, cy + 40, 9, 9, 7, 0x6aa36f],
      ];
      for (const [gx2, gy2, w, d, h, c] of gifts) {
        box(p, gx2, gy2, 0, w, d, h, c);
        box(p, gx2 + w / 2 - 1, gy2, 0, 2, d, h + 0.4, 0xf1ece4);
        box(p, gx2, gy2 + d / 2 - 1, 0, w, 2, h + 0.4, 0xf1ece4);
      }
      add(scene, p, depthOf(f.col + f.w / 2, f.row + f.d / 2) + 40);
      return;
    }
    case 'bench': {
      // 한 칸씩 잘라 그려서 앞을 지나가는 사람과 앞뒤가 맞게
      const horizontal = f.w > f.d;
      const n = horizontal ? f.w : f.d;
      for (let i = 0; i < n; i++) {
        const q: Poly[] = [];
        const bx = horizontal ? x + i * U : x;
        const by = horizontal ? y : y + i * U;
        const first = i === 0;
        const last = i === n - 1;
        // 다리 (양 끝)
        if (first || last) {
          const lx = horizontal ? bx + (first ? 3 : U - 6) : bx + 6;
          const ly = horizontal ? by + 6 : by + (first ? 3 : U - 6);
          box(q, lx, ly, 0, 3, 3, 12, 0x2c2530);
          box(q, horizontal ? lx : lx + 17, horizontal ? ly + 17 : ly, 0, 3, 3, 12, 0x2c2530);
        }
        // 앉는 판 (나무 살)
        for (let k = 0; k < 3; k++) {
          if (horizontal) box(q, bx, by + 5 + k * 7, 12, U, 6, 2.4, 0xa8744a, { right: last });
          else box(q, bx + 5 + k * 7, by, 12, 6, U, 2.4, 0xa8744a, { right: true, left: last });
        }
        // 등받이: 트리 반대쪽
        const back = f.facing;
        if (back === 'pr') box(q, bx, by + 2, 15, U, 3, 14, 0x8a5d40, { right: last });
        if (back === 'nr') box(q, bx, by + U - 5, 15, U, 3, 14, 0x8a5d40, { right: last });
        if (back === 'pc') box(q, bx + 2, by, 15, 3, U, 14, 0x8a5d40, { left: last });
        if (back === 'nc') box(q, bx + U - 5, by, 15, 3, U, 14, 0x8a5d40, { left: last });
        // 등받이·앉는 판 위 눈 조금
        box(q, bx + 4, by + 4, 14.4, 6, 4, 0.8, 0xeef3f6);
        add(scene, q, depthOf((horizontal ? f.col + i : f.col) + 0.5, (horizontal ? f.row : f.row + i) + 0.5));
      }
      return;
    }
    case 'streetLamp': {
      const cx = x + U / 2;
      const cy = y + U / 2;
      box(p, cx - 4, cy - 4, 0, 8, 8, 4, 0x2c2530);
      box(p, cx - 1.5, cy - 1.5, 4, 3, 3, 92, 0x2c2530);
      box(p, cx - 6, cy - 6, 96, 12, 12, 2, 0x2c2530);
      box(p, cx - 5, cy - 5, 98, 10, 10, 12, 0xffe2b0);
      box(p, cx - 6.5, cy - 6.5, 110, 13, 13, 3, 0x2c2530);
      box(p, cx - 5, cy - 5, 113, 10, 10, 1.2, 0xeef3f6);
      const [gx, gy] = P(cx, cy, 104);
      glow.fillStyle(0xffd08a, 0.42).fillEllipse(gx, gy, 54, 54);
      const [fx, fy] = P(cx, cy, 0);
      glow.fillStyle(0xffc27a, 0.12).fillEllipse(fx, fy, 150, 76);
      add(scene, p, depthOf(f.col + 0.5, f.row + 0.5));
      return;
    }
    case 'turntable':
      add(scene, turntablePolys(f, true), depthOf(f.col + 0.5, f.row + 0.5));
      return;
    case 'plant': {
      const cx = x + U / 2;
      const cy = y + U / 2;
      box(p, cx - 9, cy - 9, 0, 18, 18, 14, 0x5a3b2c);
      box(p, cx - 11, cy - 11, 14, 22, 22, 14, 0x2f6b45);
      box(p, cx - 7, cy - 7, 28, 14, 14, 12, 0x3f7a48);
      box(p, cx - 7, cy - 7, 40, 14, 14, 2, 0xeef3f6);
      box(p, cx - 11, cy - 11, 28, 22, 22, 1.4, 0xeef3f6, { left: false, right: false });
      add(scene, p, depthOf(f.col + 0.5, f.row + 0.5));
      return;
    }
  }
}

/** 트리 전구: 나선으로 감은 작은 불빛들이 하나씩 켜졌다 꺼진다 */
function twinkle(scene: Phaser.Scene, f: Furniture) {
  const cx = f.col * U + (f.w * U) / 2;
  const cy = f.row * U + (f.d * U) / 2;
  const bulbs: { x: number; y: number; color: number; phase: number }[] = [];
  const colors = [0xffd27a, 0xff8a6a, 0x9fd8ff, 0xfff2c8, 0xb8f08a];
  for (let i = 0; i < 6; i++) {
    const s = 44 - i * 6.5;
    const z = 16 + i * 22 + 12;
    for (let k = 0; k < 7; k++) {
      const t = (k + 0.5) / 7;
      // 보이는 두 면(왼쪽 +y 면, 오른쪽 +x 면)을 번갈아
      const [px, py] = k % 2 ? P(cx - s + s * 2 * t, cy + s + 0.6, z + Math.sin(k + i) * 6) : P(cx + s + 0.6, cy - s + s * 2 * t, z + Math.cos(k + i) * 6);
      bulbs.push({ x: px, y: py, color: colors[(i * 7 + k) % colors.length]!, phase: hash(i, k) * Math.PI * 2 });
    }
  }
  const g = scene.add.graphics().setDepth(depthOf(f.col + f.w / 2, f.row + f.d / 2) + 41);
  const halo = scene.add.graphics().setDepth(1e6 + 1).setBlendMode(Phaser.BlendModes.ADD);
  let last = 0;
  const draw = (time: number) => {
    if (time - last < 120) return;
    last = time;
    g.clear();
    halo.clear();
    const t = time / 1000;
    for (const b of bulbs) {
      const on = 0.5 + 0.5 * Math.sin(t * 2.4 + b.phase);
      g.fillStyle(b.color, 0.45 + on * 0.55).fillRect(b.x - 1.6, b.y - 1.6, 3.2, 3.2);
      if (on > 0.6) halo.fillStyle(b.color, 0.22 * on).fillCircle(b.x, b.y, 6);
    }
  };
  scene.events.on(Phaser.Scenes.Events.UPDATE, draw);
  const off = () => scene.events.off(Phaser.Scenes.Events.UPDATE, draw);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
  scene.events.once(Phaser.Scenes.Events.DESTROY, off);
}

/** 내리는 눈: 화면 위에서 천천히 흔들리며 떨어지는 작은 점들 */
function snowfall(scene: Phaser.Scene, map: CafeMap) {
  const W = map.cols * U;
  const D = map.rows * U;
  const left = P(0, D)[0] - 80;
  const right = P(W, 0)[0] + 80;
  const top = SKY_TOP - 40;
  const bottom = P(W, D)[1] + 40;
  const flakes = Array.from({ length: 110 }, (_, i) => ({
    x: left + hash(i, 1) * (right - left),
    y: top + hash(i, 2) * (bottom - top),
    v: 14 + hash(i, 3) * 18,
    s: 1 + hash(i, 4) * 1.6,
    ph: hash(i, 5) * 6.28,
  }));
  const g = scene.add.graphics().setDepth(1e6 + 5);
  let lastT = 0;
  const step = (time: number) => {
    const dt = lastT ? Math.min(0.05, (time - lastT) / 1000) : 0;
    lastT = time;
    g.clear();
    g.fillStyle(0xffffff, 0.8);
    for (const f of flakes) {
      f.y += f.v * dt;
      f.x += Math.sin(time / 900 + f.ph) * 6 * dt;
      if (f.y > bottom) {
        f.y = top;
        f.x = left + Math.random() * (right - left);
      }
      g.fillRect(f.x, f.y, f.s, f.s);
    }
  };
  scene.events.on(Phaser.Scenes.Events.UPDATE, step);
  const off = () => scene.events.off(Phaser.Scenes.Events.UPDATE, step);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
  scene.events.once(Phaser.Scenes.Events.DESTROY, off);
}

/**
 * 광장 앞쪽 두 변 밖: 연석 → 도로(차선) → 길가 눈더미 → 건너편 보도·눈밭, 눈 덮인 나무와 가로등.
 * 화면 아래가 새까맣게 비어 보이지 않게 하고, 멀어질수록 어둡게 사라진다.
 */
function renderStreets(scene: Phaser.Scene, map: CafeMap, glow: GlowLayer) {
  const W = map.cols * U;
  const D = map.rows * U;
  const ROAD = 3 * U;
  const SIDE = 2 * U;
  const FAR = 9 * U; // 이만큼 바깥까지 바닥을 깔고, 끝은 어둠으로
  const p: Poly[] = [];
  // 두 띠: 오른쪽 아래(x = W 바깥, y 는 0~D+...)와 왼쪽 아래(y = D 바깥)
  const band = (o0: number, o1: number, colorIn: number, colorOut: number) => {
    // x 쪽 띠
    p.push({ color: colorIn, colors: [colorIn, colorOut, colorOut, colorIn], pts: [P(W + o0, -2 * U), P(W + o1, -2 * U), P(W + o1, D + o1), P(W + o0, D + o0)] });
    // y 쪽 띠
    p.push({ color: colorIn, colors: [colorIn, colorIn, colorOut, colorOut], pts: [P(-2 * U, D + o0), P(W + o0, D + o0), P(W + o1, D + o1), P(-2 * U, D + o1)] });
  };
  band(0, 4, 0x9a968f, 0x8a8680); // 연석
  band(4, ROAD, 0x3a3739, 0x2f2c2e); // 도로
  band(ROAD, ROAD + SIDE, 0x6f6c69, 0x5f5c5a); // 건너편 보도
  band(ROAD + SIDE, FAR, 0x4a4846, 0x120c0a); // 눈밭 → 어둠
  add(scene, p, -1e7 - 1);

  const q: Poly[] = [];
  // 차선 (흐린 노란 점선)
  for (let t = 0; t < D + ROAD; t += 40) q.push({ color: 0xc9a85a, alpha: 0.55, pts: [P(W + ROAD / 2 - 1.2, t), P(W + ROAD / 2 + 1.2, t), P(W + ROAD / 2 + 1.2, t + 20), P(W + ROAD / 2 - 1.2, t + 20)] });
  for (let t = 0; t < W; t += 40) q.push({ color: 0xc9a85a, alpha: 0.55, pts: [P(t, D + ROAD / 2 - 1.2), P(t + 20, D + ROAD / 2 - 1.2), P(t + 20, D + ROAD / 2 + 1.2), P(t, D + ROAD / 2 + 1.2)] });
  // 길가에 치워 둔 눈더미 (연석 쪽, 건너편 보도 쪽)
  for (let i = 0; i < 14; i++) {
    const t = (i + hash(i, 3)) * ((D + ROAD) / 14);
    const s = 6 + hash(i, 4) * 8;
    box(q, W + 5, t, 0, s, s * 1.6, 2 + hash(i, 5) * 3, 0xe3e9ee);
    const u = (i + hash(i, 6)) * (W / 14);
    box(q, u, D + 5, 0, s * 1.6, s, 2 + hash(i, 7) * 3, 0xe3e9ee);
  }
  // 건너편 눈밭의 눈 얼룩
  for (let i = 0; i < 40; i++) {
    const s = 10 + hash(i, 8) * 22;
    const ox = W + ROAD + SIDE + hash(i, 9) * (FAR - ROAD - SIDE - 40);
    const oy = hash(i, 10) * (D + FAR);
    q.push({ color: 0xd8dfe5, alpha: 0.35 + hash(i, 11) * 0.25, pts: [P(ox, oy), P(ox + s, oy), P(ox + s, oy + s * 0.7), P(ox, oy + s * 0.7)] });
    const px = hash(i, 12) * (W + FAR);
    const py = D + ROAD + SIDE + hash(i, 13) * (FAR - ROAD - SIDE - 40);
    q.push({ color: 0xd8dfe5, alpha: 0.35 + hash(i, 14) * 0.25, pts: [P(px, py), P(px + s, py), P(px + s, py + s * 0.7), P(px, py + s * 0.7)] });
  }
  add(scene, q, -1e7 + 0.5);

  // 건너편 보도의 눈 덮인 나무와 가로등 (광장 쪽 사람보다 앞이니 깊이를 칸 위치대로)
  const pine = (x: number, y: number, k: number) => {
    const t: Poly[] = [];
    box(t, x - 3, y - 3, 0, 6, 6, 10, 0x4a3324);
    for (let i = 0; i < 3; i++) {
      const s = 15 - i * 4.5;
      box(t, x - s, y - s, 10 + i * 13, s * 2, s * 2, 14, shade(0x2b5a3e, i * 0.04 - (k % 2) * 0.03));
      box(t, x - s, y - s, 24 + i * 13, s * 2, s * 2, 1.5, 0xe8eef2, { left: false, right: false });
    }
    add(scene, t, depthOf(x / U, y / U));
  };
  const lamp = (x: number, y: number) => {
    const t: Poly[] = [];
    box(t, x - 1.5, y - 1.5, 0, 3, 3, 84, 0x2c2530);
    box(t, x - 5, y - 5, 84, 10, 10, 10, 0xffe2b0);
    box(t, x - 6, y - 6, 94, 12, 12, 2.5, 0x2c2530);
    add(scene, t, depthOf(x / U, y / U));
    const [gx, gy] = P(x, y, 90);
    glow.fillStyle(0xffd08a, 0.35).fillEllipse(gx, gy, 46, 46);
    const [fx, fy] = P(x, y, 0);
    glow.fillStyle(0xffc27a, 0.1).fillEllipse(fx, fy, 160, 80);
  };
  const sx = W + ROAD + SIDE * 0.5;
  const sy = D + ROAD + SIDE * 0.5;
  for (let i = 0; i < 4; i++) {
    pine(sx, (i + 0.3) * (D / 4) + 30, i);
    pine((i + 0.6) * (W / 4) - 20, sy, i + 1);
  }
  lamp(sx, D * 0.5);
  lamp(W * 0.5, sy);
  lamp(sx, sy);
}

/** 한국 시간 2027년 1월 1일 0시 */
const NEW_YEAR = Date.UTC(2026, 11, 31, 15, 0, 0);

/**
 * 트리 위 전광판: 2027년까지 남은 시간을 1초마다. 새해가 되면 인사로 바뀌고 첫 10분 동안 불꽃놀이.
 */
function newYearCountdown(scene: Phaser.Scene, f: Furniture) {
  const cx = f.col * U + (f.w * U) / 2;
  const cy = f.row * U + (f.d * U) / 2;
  const [x, y] = P(cx, cy, 215);
  const label = scene.add
    .text(x, y, '', {
      fontFamily: 'Galmuri11, sans-serif',
      fontSize: '13px',
      color: '#ffe2a8',
      align: 'center',
      backgroundColor: '#1a120dd9',
      padding: { x: 9, y: 5 },
      stroke: '#3a1f10',
      strokeThickness: 2,
      resolution: 2,
    })
    .setOrigin(0.5, 1)
    .setDepth(1e6 + 6);
  const [gx, gy] = P(cx, cy, 200);
  const halo = scene.add.graphics().setDepth(1e6 + 5).setBlendMode(Phaser.BlendModes.ADD);
  halo.fillStyle(0xffc27a, 0.12).fillEllipse(gx, gy - 8, 190, 46);
  const pad = (n: number) => String(n).padStart(2, '0');
  const tick = () => {
    const left = NEW_YEAR - Date.now();
    if (left > 0) {
      const s = Math.floor(left / 1000);
      const d = Math.floor(s / 86400);
      const hms = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
      label.setText(`2027년까지\n${d > 0 ? `${d}일 ` : ''}${hms}`);
    } else label.setText('2027년\n새해 복 많이 받으세요!');
  };
  tick();
  scene.time.addEvent({ delay: 1000, loop: true, callback: tick });

  // 새해 첫 10분: 트리 위로 불꽃놀이
  const sparks = new Sparks(scene, 1e6 + 4);
  let next = 0;
  const colors = [0xffd27a, 0xff8a6a, 0x9fd8ff, 0xb8f08a, 0xff9fd0];
  const step = (time: number) => {
    const since = Date.now() - NEW_YEAR;
    if (since < 0 || since > 10 * 60_000) {
      sparks.clear();
      return;
    }
    if (time > next) {
      next = time + 500 + Math.random() * 900;
      sparks.burst(x + (Math.random() - 0.5) * 360, y - 40 - Math.random() * 120, colors, 'ring', false, 1.6 / scene.cameras.main.zoom);
    }
  };
  scene.events.on(Phaser.Scenes.Events.UPDATE, step);
  const off = () => scene.events.off(Phaser.Scenes.Events.UPDATE, step);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
  scene.events.once(Phaser.Scenes.Events.DESTROY, off);
}

/** 광장 카페 간판 글씨 (반 id → 글씨). 반 기금 금색 현판이 글씨 색을 바꾼다 */
export const plazaSigns = new Map<string, Phaser.GameObjects.Text>();

/** 금색 현판: 그 반 간판 판을 금테로 덮는 다각형 (구워 둔 간판 위에 따로 얹는다) */
export function goldSignPolys(cafe: string): Poly[] {
  const cf = PLAZA_CAFES.find((c) => c.cafe === cafe);
  if (!cf) return [];
  const s = cf.side;
  const mid = ((cf.span[0] + cf.span[1]) * U) / 2;
  const GOLD = 0xe0b04a;
  const out: Poly[] = [];
  out.push(qv(s, mid - 46.5, mid + 46.5, -3.9, 123, 153, GOLD, { colors: [0xb07e2a, 0xb07e2a, 0xffe08a, 0xffe08a] }));
  out.push(qv(s, mid - 43, mid + 43, -4, 126.5, 149.5, 0x2a1e14));
  out.push(qv(s, mid - 41.5, mid + 41.5, -4.1, 128, 129, GOLD, { alpha: 0.85 }));
  out.push(qv(s, mid - 41.5, mid + 41.5, -4.1, 147, 148, GOLD, { alpha: 0.85 }));
  // 양 끝 작은 장식 못
  for (const u of [mid - 44.8, mid + 43.2]) out.push(qv(s, u, u + 1.6, -4.1, 137, 139, 0xfff0b8));
  return out;
}
