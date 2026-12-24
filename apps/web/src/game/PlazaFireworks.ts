import Phaser from 'phaser';
import { endAt, limitToLast, onChildAdded, orderByChild, query, ref, startAt } from 'firebase/database';
import { PLAZA_ROOM, type FireworkEvent, type FireworkKind } from '@doit/shared';
import { rtdb } from '../firebase/client';
import { serverNow, toLocal } from '../multiplayer/interact';
import { useAuthStore } from '../stores/auth';
import { UNIT, project } from './iso';
import { Sparks, type BurstShape } from './world/fireworks';
import type { CafeMap } from './world/cafe';

/** 종류별 색·모양 */
const LOOK: Record<FireworkKind, { colors: number[]; shape: BurstShape; mixed: boolean }> = {
  gold: { colors: [0xffd27a, 0xffe9b0, 0xffb84a], shape: 'ring', mixed: true },
  color: { colors: [0xff8a6a, 0x9fd8ff, 0xb8f08a, 0xff9fd0, 0xffd27a], shape: 'ring', mixed: true },
  heart: { colors: [0xff7a9a, 0xffb0c4], shape: 'heart', mixed: true },
};
/** 이보다 오래된 폭죽은 (방에 늦게 들어왔으면) 터뜨리지 않는다 */
const FRESH_MS = 4000;

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

/**
 * 광장 폭죽: rooms/plaza/fireworks 에 새로 올라온 것을 하늘에 터뜨리고 "OO님의 폭죽" 을 잠깐 띄운다.
 * 자리는 폭죽 키로 정해서 모두의 화면에서 대략 같은 곳에 터진다.
 */
export function setupPlazaFireworks(scene: Phaser.Scene, map: CafeMap) {
  if (map.kind !== 'plaza' || !useAuthStore.getState().uid) return;
  const sparks = new Sparks(scene, 1e6 + 4, false);
  const center = project((map.cols * UNIT) / 2, (map.rows * UNIT) / 2);
  const seen = new Set<string>();

  const fire = (key: string, ev: FireworkEvent) => {
    if (seen.has(key)) return;
    seen.add(key);
    const look = LOOK[ev.kind] ?? LOOK.gold;
    // 광장은 멀리 잡혀 있어서(확대 < 1) 불꽃을 화면 기준 크기로 키운다
    const k = 1 / scene.cameras.main.zoom;
    const x = center.x + (hash(key) - 0.5) * 420;
    // 광장 위 하늘 (지붕 위에서 터져도 보이게 일반 합성으로 그린다)
    const y = center.y - 300 - hash(key + 'y') * 110;
    // 늦게 받은 만큼 조금 늦게 (거의 바로)
    const wait = Math.max(0, Math.min(600, toLocal(ev.at) + 300 - Date.now()));
    scene.time.delayedCall(wait, () => {
      sparks.burst(x, y, look.colors, look.shape, look.mixed, 2.2 * k);
      const label = scene.add
        .text(x, y + 60, `${ev.byName}님의 폭죽`, {
          fontFamily: 'Galmuri11, sans-serif',
          fontSize: '11px',
          color: '#ffe2a8',
          backgroundColor: '#1a120dcc',
          padding: { x: 6, y: 3 },
          resolution: 2,
        })
        .setOrigin(0.5)
        .setScale(k)
        .setDepth(1e6 + 6);
      scene.tweens.add({ targets: label, y: y + 60 - 14 * k, alpha: 0, delay: 1800, duration: 700, onComplete: () => label.destroy() });
    });
  };

  const q = query(ref(rtdb, `rooms/${PLAZA_ROOM}/fireworks`), orderByChild('at'), startAt(serverNow() - FRESH_MS), endAt(Number.MAX_SAFE_INTEGER), limitToLast(20));
  const off = onChildAdded(q, (s) => {
    const ev = s.val() as FireworkEvent | null;
    if (!s.key || !ev || typeof ev.at !== 'number' || serverNow() - ev.at > FRESH_MS) return;
    fire(s.key, ev);
  });
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
  scene.events.once(Phaser.Scenes.Events.DESTROY, off);
}
