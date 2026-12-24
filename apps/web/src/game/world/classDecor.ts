import Phaser from 'phaser';
import { cafeOf, unlockedUpgrades, type UpgradeId } from '@doit/shared';
import { UNIT as U, boxPolys, depthOf, fillPolys, type Poly, type Pt } from '../iso';
import { useFundStore } from '../../stores/spend';
import { GlowLayer } from './glow';
import { goldSignPolys, plazaSigns } from './renderPlaza';
import type { CafeMap } from './cafe';

/**
 * 반 공동 기금으로 열린 장식 (shared/fund.ts).
 * 구워 둔 바닥·벽(sceneKey 캐시)에는 넣지 않고 그 위에 따로 그린다:
 * 반마다 다른 장식이 캐시를 타고 다른 반 카페에 새지 않고, 기금이 차는 순간 바로 나타난다.
 * 장식은 정적이라 다시 그리는 건 열린 목록이 바뀔 때뿐 (매 프레임 할 일 없음).
 */

const P = (x: number, y: number, z = 0): Pt => [x - y, (x + y) / 2 - z];
const box = (out: Poly[], x: number, y: number, z: number, w: number, d: number, h: number, color: number, faces?: Parameters<typeof boxPolys>[7]) =>
  out.push(...boxPolys(x, y, z, w, d, h, color, faces));
/** 오른쪽 뒷벽(y = yo) 위 사각형 */
const onWallR = (x0: number, x1: number, z0: number, z1: number, color: number, yo = 0.6): Poly => ({ color, pts: [P(x0, yo, z0), P(x1, yo, z0), P(x1, yo, z1), P(x0, yo, z1)] });

const WALL_DEPTH = -1e7 + 7;
const GOLD = 0xe0b04a;
/** 큰 화분 세트 자리 (빈 구석). 열리면 막힌 칸이 된다 */
const PLANT_TILES: [number, number][] = [
  [17, 0],
  [0, 1],
  [17, 13],
];
/** 캣타워 자리 (1층 고양이 구역 왼쪽 구석, 진열장 앞) */
export const CAT_TOWER = { col: 2, row: 1, z: 44 };

export interface ClassDecor {
  has(id: UpgradeId): boolean;
  /** 보고 있는 반이 바뀌었을 수 있을 때 다시 맞춘다 (어드민이 같은 층에서 다른 반으로) */
  refresh(): void;
}

/** 1층 카페(지금 보는 반) 또는 광장(네 반 간판)에 장식을 얹는다 */
export function setupClassDecor(scene: Phaser.Scene, map: CafeMap, cafeNow: () => string | null): ClassDecor {
  let owned = new Set<UpgradeId>();
  if (map.kind !== 'cafe' && map.kind !== 'plaza') return { has: () => false, refresh: () => {} };
  let made: Phaser.GameObjects.GameObject[] = [];
  let key = '';
  const blockedBefore = new Map<string, boolean>();

  const clear = () => {
    for (const o of made) o.destroy();
    made = [];
    // 화분 칸 막은 것 되돌리기
    for (const [k, v] of blockedBefore) {
      const [c, r] = k.split(',').map(Number) as [number, number];
      if (map.blocked[r]?.[c] !== undefined) map.blocked[r]![c] = v;
    }
    blockedBefore.clear();
  };

  /** fn 이 장면에 새로 더한 것들을 기억해 둔다 (다음에 지우려고) */
  const track = (fn: () => void) => {
    const before = new Set(scene.children.list);
    fn();
    for (const o of scene.children.list) if (!before.has(o)) made.push(o);
  };

  const sync = () => {
    if (map.kind === 'plaza') return syncPlaza();
    const cafe = cafeNow();
    const fund = (cafe && useFundStore.getState().funds[cafe]?.fund) || 0;
    const ids = unlockedUpgrades(fund);
    const k = `${cafe}|${ids.join(',')}`;
    if (k === key) return;
    key = k;
    clear();
    owned = new Set(ids);
    if (!ids.length) return;
    track(() => drawCafe(scene, map, owned, cafeOf(cafe)?.short ?? '', blockedBefore));
  };

  const origColor = new Map<string, string>();
  const syncPlaza = () => {
    const funds = useFundStore.getState().funds;
    const gold = [...plazaSigns.keys()].filter((c) => unlockedUpgrades(funds[c]?.fund ?? 0).includes('goldPlaque'));
    const k = gold.join(',');
    if (k === key) return;
    key = k;
    clear();
    for (const [c, t] of plazaSigns) {
      if (!origColor.has(c)) origColor.set(c, String(t.style.color));
      t.setColor(gold.includes(c) ? '#ffe08a' : origColor.get(c)!);
    }
    if (!gold.length) return;
    track(() => {
      const g = scene.add.graphics().setDepth(-1e7 + 1.9);
      for (const c of gold) fillPolys(g, goldSignPolys(c));
    });
  };

  sync();
  const off = useFundStore.subscribe(sync);
  const cleanup = () => {
    off();
    made = [];
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
  scene.events.once(Phaser.Scenes.Events.DESTROY, cleanup);
  return { has: (id) => owned.has(id), refresh: sync };
}

function drawCafe(scene: Phaser.Scene, map: CafeMap, has: Set<UpgradeId>, short: string, blockedBefore: Map<string, boolean>) {
  const glow = new GlowLayer(scene, 1e6);
  const wall: Poly[] = [];

  // 액자 갤러리: 진열장 위 네온사인보다 높은 벽에 액자 셋
  if (has.has('gallery')) {
    const frames: [number, number, number, number, number, number][] = [
      // x0, x1, z0, z1, 그림 색, 무늬 색
      [1.7 * U, 2.9 * U, 156, 196, 0x8fb5d9, 0xf3e3c6],
      [3.25 * U, 4.75 * U, 150, 202, 0xf0d9b5, 0xc8643f],
      [5.1 * U, 6.3 * U, 160, 192, 0x9cc49a, 0x5e7a5a],
    ];
    for (const [x0, x1, z0, z1, c1, c2] of frames) {
      wall.push(onWallR(x0 - 3, x1 + 3, z0 - 3, z1 + 3, 0x3a2c26, 0.4));
      wall.push(onWallR(x0, x1, z0, z1, c1, 0.6));
      wall.push(onWallR(x0, x1, z0, z0 + (z1 - z0) * 0.4, c2, 0.7));
      wall.push(onWallR((x0 + x1) / 2 - 4, (x0 + x1) / 2 + 4, z0 + (z1 - z0) * 0.55, z0 + (z1 - z0) * 0.75, 0xfff4dc, 0.75));
    }
  }

  // 금색 반 현판: 메뉴판 위
  if (has.has('goldPlaque')) {
    const x0 = 10.5 * U;
    const x1 = 13.7 * U;
    wall.push(onWallR(x0 - 2, x1 + 2, 132, 162, 0x7a5a24, 0.4));
    wall.push({ ...onWallR(x0, x1, 134, 160, GOLD, 0.6), colors: [0xb07e2a, 0xb07e2a, 0xffe08a, 0xffe08a] });
    wall.push(onWallR(x0 + 4, x1 - 4, 137.5, 156.5, 0x3a2a18, 0.7));
    const [tx, ty] = P((x0 + x1) / 2, 1, 147);
    scene.add
      .text(tx, ty, `2학년 ${short}`, { fontFamily: 'Galmuri11, sans-serif', fontSize: '11px', color: '#ffe08a', resolution: 2 })
      .setOrigin(0.5)
      .setDepth(WALL_DEPTH + 1);
    const [gx, gy] = P((x0 + x1) / 2, 4, 147);
    glow.fillStyle(0xffd27a, 0.12).fillEllipse(gx, gy, 130, 40);
  }

  // 창가 꼬마전구: 왼쪽 벽 창문 위로 늘어진 전구 줄
  if (has.has('stringLights')) {
    const bulbs = [0xffd27a, 0xff9f7a, 0xfff0c8, 0xb8e0a0];
    const line = (y: number, z: number): Pt => P(1.5, y, z);
    for (const [a, b] of map.windows) {
      const y0 = (a - 0.15) * U;
      const y1 = (b + 0.15) * U;
      const n = 9;
      for (let i = 0; i < n; i++) {
        const t0 = i / n;
        const t1 = (i + 1) / n;
        const zAt = (t: number) => 226 - Math.sin(t * Math.PI) * 14;
        const [ax, ay] = line(y0 + (y1 - y0) * t0, zAt(t0));
        const [bx, by] = line(y0 + (y1 - y0) * t1, zAt(t1));
        wall.push({ color: 0x2a201a, pts: [[ax, ay - 0.6], [bx, by - 0.6], [bx, by + 0.6], [ax, ay + 0.6]] });
        if (i === 0) continue;
        const [px, py] = line(y0 + (y1 - y0) * t0, zAt(t0) - 3);
        const c = bulbs[i % bulbs.length]!;
        wall.push({ color: c, pts: [[px - 1.6, py - 2], [px + 1.6, py - 2], [px + 1.6, py + 1.6], [px - 1.6, py + 1.6]] });
        glow.fillStyle(c, 0.22).fillCircle(px, py, 7);
      }
    }
  }
  if (wall.length) fillPolys(scene.add.graphics().setDepth(WALL_DEPTH), wall);

  // 바닥 러그 교체: 큰 테이블 아래 무늬 러그 (원래 러그 위, 그림자 아래)
  if (has.has('rug')) {
    const r = map.rugs[0];
    if (r) {
      const x0 = r.col * U + 6;
      const y0 = r.row * U + 6;
      const x1 = (r.col + r.w) * U - 6;
      const y1 = (r.row + r.d) * U - 6;
      const q = (a: number, b: number, c: number, d: number, color: number): Poly => ({ color, pts: [P(a, b), P(c, b), P(c, d), P(a, d)] });
      const p: Poly[] = [q(x0, y0, x1, y1, 0x5a2a2a), q(x0 + 5, y0 + 5, x1 - 5, y1 - 5, 0xd9b26a), q(x0 + 8, y0 + 8, x1 - 8, y1 - 8, 0x8c3a34)];
      // 가장자리 무늬 (작은 마름모 줄)
      for (let x = x0 + 16; x < x1 - 12; x += 14)
        for (const y of [y0 + 14, y1 - 14]) p.push({ color: 0xe8c98a, pts: [P(x, y - 3), P(x + 3, y), P(x, y + 3), P(x - 3, y)] });
      p.push(q(x0 + 22, y0 + 22, x1 - 22, y1 - 22, 0x2f4a5e));
      p.push(q(x0 + 26, y0 + 26, x1 - 26, y1 - 26, 0x9c4a3c));
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      p.push({ color: 0xe8c98a, pts: [P(cx, cy - 26), P(cx + 26, cy), P(cx, cy + 26), P(cx - 26, cy)] });
      p.push({ color: 0x2f4a5e, pts: [P(cx, cy - 16), P(cx + 16, cy), P(cx, cy + 16), P(cx - 16, cy)] });
      fillPolys(scene.add.graphics().setDepth(-1e7 + 3), p);
    }
  }

  // 큰 화분 세트: 빈 구석에 키 큰 화분 (그 칸은 막는다)
  if (has.has('plants')) {
    for (const [c, r] of PLANT_TILES) {
      blockedBefore.set(`${c},${r}`, map.blocked[r]?.[c] ?? false);
      if (map.blocked[r]?.[c] !== undefined) map.blocked[r]![c] = true;
      const p: Poly[] = [];
      const cx = c * U + U / 2;
      const cy = r * U + U / 2;
      box(p, cx - 9, cy - 9, 0, 18, 18, 18, 0xd9c6ad);
      box(p, cx - 9.5, cy - 9.5, 16, 19, 19, 3, 0xc4b096);
      box(p, cx - 8, cy - 8, 19, 16, 16, 1, 0x4a3426);
      const leaves: [number, number, number, number][] = [
        [-12, -4, 26, 12],
        [2, -10, 34, 12],
        [-9, 3, 44, 12],
        [1, 0, 54, 13],
        [-11, -11, 62, 11],
        [-4, -4, 72, 12],
      ];
      leaves.forEach(([dx, dy, z, s], i) => box(p, cx + dx, cy + dy, z, s, s, s * 0.6, i % 2 ? 0x5c9a5a : 0x3f7a48));
      fillPolys(scene.add.graphics().setDepth(depthOf(c + 0.5, r + 0.5)), p);
    }
  }

  // 고양이 캣타워: 기둥 셋 + 층층 발판 + 꼭대기 방석 (치즈가 가끔 올라가 쉰다)
  if (has.has('catTower')) {
    const { col: c, row: r, z: top } = CAT_TOWER;
    blockedBefore.set(`${c},${r}`, map.blocked[r]?.[c] ?? false);
    if (map.blocked[r]?.[c] !== undefined) map.blocked[r]![c] = true;
    const p: Poly[] = [];
    const x = c * U;
    const y = r * U;
    const rope = 0xc9a777;
    const plush = 0xd8cfc4;
    box(p, x + 2, y + 2, 0, U - 4, U - 4, 3, plush);
    box(p, x + 6, y + 6, 3, 4, 4, 18, rope);
    box(p, x + U - 10, y + U - 10, 3, 4, 4, 30, rope);
    box(p, x + 3, y + 3, 21, 16, 16, 3, plush);
    box(p, x + 12, y + 12, 33, 18, 18, 3, plush);
    box(p, x + 14, y + 6, 36, 4, 4, top - 36, rope);
    box(p, x + 4, y + 4, top - 3, U - 8, U - 8, 3, plush);
    box(p, x + 6, y + 6, top, U - 12, U - 12, 2, 0xc77a8a);
    // 매달린 공
    box(p, x + 4, y + 17, 26, 1, 1, 7, 0x8a7a68);
    box(p, x + 2.5, y + 15.5, 22, 4, 4, 4, 0xe8743a);
    fillPolys(scene.add.graphics().setDepth(depthOf(c + 0.5, r + 0.5)), p);
  }

  // 샹들리에: 큰 테이블 위 (사람보다 높이 걸려 있어 맨 앞에 그린다)
  if (has.has('chandelier')) {
    const t = map.furniture.find((f) => f.kind === 'table');
    if (t) {
      const cx = (t.col + t.w / 2) * U;
      const cy = (t.row + t.d / 2) * U;
      const p: Poly[] = [];
      const brass = 0xc9a04a;
      box(p, cx - 0.6, cy - 0.6, 150, 1.2, 1.2, 160, 0x3a2c26);
      box(p, cx - 3, cy - 3, 140, 6, 6, 10, brass);
      // 둥근 고리 (팔 여섯)
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const ax = cx + Math.cos(a) * 22;
        const ay = cy + Math.sin(a) * 22;
        box(p, (cx + ax) / 2 - 1, (cy + ay) / 2 - 1, 128, 2, 2, 12, brass);
        box(p, ax - 2.5, ay - 2.5, 126, 5, 5, 3, brass);
        box(p, ax - 1.2, ay - 1.2, 129, 2.4, 2.4, 6, 0xf6efe2);
        box(p, ax - 1, ay - 1, 135, 2, 2, 2.5, 0xffd27a);
        const [gx, gy] = P(ax, ay, 137);
        glow.fillStyle(0xffc27a, 0.2).fillCircle(gx, gy, 10);
      }
      const [gx, gy] = P(cx, cy, 128);
      glow.fillStyle(0xffc27a, 0.1).fillEllipse(gx, gy + 6, 120, 60);
      // 테이블 위에 고이는 빛
      const [fx, fy] = P(cx, cy, 30);
      glow.fillStyle(0xffb877, 0.08).fillEllipse(fx, fy, 200, 80);
      fillPolys(scene.add.graphics().setDepth(8e5), p);
    }
  }
}
