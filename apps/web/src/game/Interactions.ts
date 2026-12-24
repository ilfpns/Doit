import Phaser from 'phaser';
import { Aquarium, FEED_BUSY_MS, FEED_COOLDOWN_MS } from './Aquarium';
import { CAT_COOLDOWN_MS, CAT_REACT_MS, type CatSprite } from './CatSprite';
import { ContextMenu, type MenuItem } from './ContextMenu';
import type { Turntable } from './Turntable';
import { UNIT } from './iso';
import type { CafeMap } from './world/cafe';
import { STEP_HEIGHT } from './world/types';
import { currentRoomId } from '../hooks/usePresence';
import { claimInteract, isFree, releaseInteract, serverNow, toLocal, watchInteracts, type InteractKind, type InteractLock } from '../multiplayer/interact';
import { CHURU_COST, CHURU_PAY_MS } from '@doit/shared';
import { call, errorMessage } from '../firebase/api';
import { useAuthStore } from '../stores/auth';
import { gameEvents, useGameStore } from '../stores/game';

type Tile = { col: number; row: number };

/** 씬이 넘겨주는 이동 기능 (WorldScene 의 approach 등) */
export interface Walker {
  player(): Tile | undefined;
  /** 자리에 앉아 있나 (앉아 있으면 가까워도 일어나서 다가간다) */
  seated(): boolean;
  /** goal 칸의 exact 지점까지 걸어가서 도착하면 cb. 길이 없으면 false */
  approach(goal: Tile, exact: Tile, cb: () => void): boolean;
  /** approach 로 가는 중인가 (다른 곳을 누르거나 키보드로 움직이면 false 가 된다) */
  approaching(): boolean;
  cancelApproach(): void;
  /** 그쪽을 보고 선다 */
  face(t: Tile): void;
}

/** 이만큼(타일) 안에 있으면 바로 메뉴 */
const REACH = 1.3;
/** 이만큼 지나도 못 가면 포기 */
const GIVE_UP_MS = 12_000;
/** 고양이가 움직여서 다시 목표를 잡는 최소 간격 */
const RETARGET_MS = 400;
const TANK_ID = 'aquarium-1F';

type Target =
  | { kind: 'cat'; id: string; cat: CatSprite }
  | { kind: 'tank'; id: string; tank: Aquarium; /** 어항 안 x (먹이 뿌릴 곳) */ x: number; wx: number; wy: number };

/**
 * 고양이(쓰다듬기·츄르)와 어항(밥 주기).
 *
 * 1. 누르면 그 앞 빈칸까지 걸어가고(고양이: 옆 칸 중 나와 가까운 곳, 어항: 앞 줄에서 누른 곳과 가까운 칸),
 *    도착하면 메뉴가 뜬다. 고양이가 그사이 걸어가면 다시 목표를 잡고, 너무 오래 걸리면 포기한다.
 * 2. 메뉴를 고르면 rooms/{방}/interact/{대상} 잠금을 잡는다. 다른 사람이 하는 중이거나 쿨타임이면 못 고른다.
 * 3. 잠금이 생기면 같은 방 모두의 화면에서 같은 반응(하트·츄르·먹이)이 나온다. 고양이는 그동안 멈춘다.
 *
 * 클릭 판정은 씬 pointerup 에서 이 함수가 돌려준 hook 으로 직접 한다 (위에 겹친 캐릭터·움직이는 고양이에도 정확하게).
 * hook 이 true 면 씬은 걷지 않는다.
 */
export function setupInteractions(scene: Phaser.Scene, map: CafeMap, cats: CatSprite[], walker: Walker, turntable: Turntable | null = null): (p: Phaser.Input.Pointer) => boolean {
  const menu = new ContextMenu(scene);
  const tank = Aquarium.create(scene, map);
  const roomId = currentRoomId();
  const locks = new Map<string, InteractLock>();
  const played = new Set<string>();
  let alive = true;
  let pending: { t: Target; started: number; goal: Tile | null; lastTry: number; tries: number } | null = null;

  // ── 반응 재생 (모두의 화면) ──────────────────────────────
  const play = (id: string, lock: InteractLock) => {
    if (!alive) return;
    const key = `${id}|${lock.uid}|${lock.at}`;
    if (played.has(key)) return;
    played.add(key);
    if (played.size > 200) played.delete(played.values().next().value!);
    if (lock.busy <= serverNow()) return; // 이미 끝난 반응 (방에 늦게 들어옴)
    // 츄르는 돈을 받은 뒤(paidAt)부터 다 같이 먹는 모습
    if (lock.kind === 'treat') {
      if (!lock.paidAt) {
        played.delete(key);
        return;
      }
      cats.find((c) => c.def.id === id)?.react('treat', { col: lock.col, row: lock.row }, toLocal(lock.paidAt));
      return;
    }
    if (lock.kind === 'feed') {
      if (id === TANK_ID) tank?.feed(lock.x);
      return;
    }
    cats.find((c) => c.def.id === id)?.react(lock.kind, { col: lock.col, row: lock.row }, toLocal(lock.at));
  };

  const offWatch = useAuthStore.getState().uid
    ? watchInteracts(roomId, (id, lock) => {
        if (lock) {
          locks.set(id, lock);
          play(id, lock);
        } else locks.delete(id);
      })
    : () => {};

  // ── 다가가기 ─────────────────────────────────────────────
  /** 대상까지 거리 (고양이: 몸 중심, 어항: 앞 가장자리의 누른 곳) */
  const reachDist = (t: Target, p: Tile) => {
    if (t.kind === 'cat') return Math.hypot(t.cat.col - p.col, t.cat.row - p.row);
    const f = t.tank.front;
    const cx = Phaser.Math.Clamp(t.x / UNIT, f.c0 + 0.3, f.c1 + 0.7);
    return Math.hypot(cx - p.col, f.row - p.row);
  };
  const focus = (t: Target): Tile => {
    if (t.kind === 'cat') return { col: t.cat.col, row: t.cat.row };
    const f = t.tank.front;
    return { col: Phaser.Math.Clamp(t.x / UNIT, f.c0 + 0.3, f.c1 + 0.7), row: f.row - 0.5 };
  };
  const walkable = (c: number, r: number) => map.blocked[r]?.[c] === false && !map.seats.some((s) => s.col === c && s.row === r);

  /** 설 칸 후보 (가까운 순) */
  const candidates = (t: Target, me: Tile): { tile: Tile; exact: Tile }[] => {
    const out: { tile: Tile; exact: Tile; d: number }[] = [];
    if (t.kind === 'cat') {
      const cc = Math.floor(t.cat.col);
      const cr = Math.floor(t.cat.row);
      const h0 = map.heights[cr]?.[cc] ?? 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const c = cc + dc;
          const r = cr + dr;
          if ((!dc && !dr) || !walkable(c, r) || Math.abs((map.heights[r]?.[c] ?? 0) - h0) > STEP_HEIGHT) continue;
          // 그 칸 안에서 고양이에 가장 가까운 곳 (가장자리에서 조금 떨어뜨려 벽·가구에 안 걸리게)
          const exact = { col: Phaser.Math.Clamp(t.cat.col, c + 0.25, c + 0.75), row: Phaser.Math.Clamp(t.cat.row, r + 0.25, r + 0.75) };
          out.push({ tile: { col: c, row: r }, exact, d: Math.hypot(c + 0.5 - me.col, r + 0.5 - me.row) });
        }
    } else {
      const f = t.tank.front;
      const want = t.x / UNIT;
      for (let c = f.c0; c <= f.c1; c++) {
        if (!walkable(c, f.row)) continue;
        out.push({ tile: { col: c, row: f.row }, exact: { col: Phaser.Math.Clamp(want, c + 0.25, c + 0.75), row: f.row + 0.35 }, d: Math.abs(c + 0.5 - want) });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  };

  const go = () => {
    if (!pending) return;
    const me = walker.player();
    if (!me) {
      pending = null;
      return;
    }
    pending.lastTry = Date.now();
    if (!walker.seated() && reachDist(pending.t, me) <= REACH) {
      arrive();
      return;
    }
    for (const c of candidates(pending.t, me)) {
      if (walker.approach(c.tile, c.exact, onArrive)) {
        pending.goal = c.exact;
        return;
      }
    }
    pending = null; // 갈 길이 없다
  };

  function onArrive() {
    if (!pending) return;
    const me = walker.player();
    if (me && reachDist(pending.t, me) <= REACH) arrive();
    else if (Date.now() - pending.started < GIVE_UP_MS && pending.tries++ < 4) go(); // 고양이가 움직였다: 다시
    else pending = null;
  }

  function arrive() {
    const t = pending?.t;
    pending = null;
    if (!t) return;
    if (walker.approaching()) walker.cancelApproach();
    walker.face(focus(t));
    openMenu(t);
  }

  const start = (t: Target) => {
    menu.close();
    pending = { t, started: Date.now(), goal: null, lastTry: 0, tries: 0 };
    go();
  };

  const tick = () => {
    if (!pending) return;
    // 다른 곳을 누르거나 키보드로 움직여서 취소됨
    if (!walker.approaching()) {
      pending = null;
      return;
    }
    const now = Date.now();
    if (now - pending.started > GIVE_UP_MS) {
      walker.cancelApproach();
      pending = null;
      return;
    }
    // 가는 사이 고양이가 자리를 옮겼으면 새로 옆 칸을 잡는다
    const t = pending.t;
    if (t.kind === 'cat' && pending.goal && now - pending.lastTry > RETARGET_MS && Math.hypot(t.cat.col - pending.goal.col, t.cat.row - pending.goal.row) > REACH + 0.2) go();
  };

  // ── 메뉴 ─────────────────────────────────────────────────
  /** 잠금 상태에 따른 항목 (다른 사람이 하는 중 / 쿨타임이면 못 고름) */
  const item = (t: Target, label: string, kind: InteractKind, busyMs: number, coolMs: number): MenuItem => {
    const lock = locks.get(t.id);
    const now = serverNow();
    if (!isFree(lock, now) && lock) {
      const mine = lock.uid === useAuthStore.getState().uid;
      const why = now < lock.busy ? (mine ? '하는 중' : `${lock.name}님이 하는 중`) : `${Math.ceil((lock.until - now) / 1000)}초`;
      return { label: `${label} (${why})`, disabled: true, onSelect: () => {} };
    }
    return { label, onSelect: () => act(t, kind, busyMs, coolMs) };
  };

  const openMenu = (t: Target) => {
    if (t.kind === 'cat') {
      menu.open(t.cat.x, t.cat.y - 22, t.cat.def.name, [
        item(t, '쓰다듬기', 'pet', CAT_REACT_MS.pet, CAT_COOLDOWN_MS.pet),
        item(t, `츄르 주기 (${CHURU_COST}코인)`, 'treat', CHURU_PAY_MS, CHURU_PAY_MS),
        { label: '용품 사기', onSelect: () => gameEvents.emit('openCatGoods', { catId: t.id, name: t.cat.def.name, room: roomId }) },
      ]);
    } else menu.open(t.wx, t.wy, '어항', [item(t, '밥 주기', 'feed', FEED_BUSY_MS, FEED_COOLDOWN_MS)]);
  };

  /** 잠금을 잡고, 잡으면 반응 (구독으로도 오지만 바로 보이게 여기서도 재생: 같은 잠금은 한 번만) */
  const act = (t: Target, kind: InteractKind, busyMs: number, coolMs: number) => {
    const me = walker.player();
    const uid = useAuthStore.getState().uid;
    if (!me) return;
    const x = t.kind === 'tank' ? t.x : undefined;
    if (!uid) {
      // 로그인 전(개발 화면 등): 내 화면에서만
      if (t.kind === 'cat') t.cat.react(kind as 'pet' | 'treat', me, Date.now());
      else t.tank.feed(x);
      return;
    }
    const name = useGameStore.getState().name || '친구';
    // 츄르: 코인이 모자라면 잠금도 잡지 않는다
    if (kind === 'treat' && (useAuthStore.getState().profile?.coins ?? 0) < CHURU_COST) {
      say(t, `코인이 부족해요 (${CHURU_COST}코인 필요)`);
      return;
    }
    claimInteract(roomId, t.id, { uid, name }, kind, busyMs, coolMs, { col: me.col, row: me.row, x }).then((lock) => {
      if (!alive) return;
      if (lock && kind === 'treat') {
        // 잠금 → 결제 → (서버가 paidAt 을 적으면) 반응. 결제가 안 되면 잠금을 바로 놓는다
        call('payChuru', { room: roomId, catId: t.id, at: lock.at }).catch((e) => {
          releaseInteract(roomId, t.id, uid, lock.at);
          if (alive) say(t, errorMessage(e));
        });
        return;
      }
      if (lock) play(t.id, lock);
      else {
        const other = locks.get(t.id);
        say(t, other && other.uid !== uid ? `${other.name}님이 먼저 했어요` : '잠시 뒤에 다시 해 주세요');
      }
    });
  };

  /** 대상 위에 잠깐 뜨는 안내 */
  const say = (t: Target, text: string) => {
    const x = t.kind === 'cat' ? t.cat.x : t.wx;
    const y = t.kind === 'cat' ? t.cat.y - 44 : t.wy - 12;
    const k = 1 / scene.cameras.main.zoom;
    const label = scene.add
      .text(x, y, text, { fontFamily: 'Galmuri11, sans-serif', fontSize: '11px', color: '#f6ead8', backgroundColor: '#21170f', padding: { x: 5, y: 3 }, resolution: 2 })
      .setOrigin(0.5, 1)
      .setScale(k)
      .setDepth(1e6 + 21);
    scene.tweens.add({ targets: label, y: y - 10 * k, alpha: 0, delay: 1400, duration: 500, onComplete: () => label.destroy() });
  };

  scene.events.on(Phaser.Scenes.Events.UPDATE, tick);
  const cleanup = () => {
    if (!alive) return;
    alive = false;
    pending = null;
    offWatch();
    scene.events.off(Phaser.Scenes.Events.UPDATE, tick);
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
  scene.events.once(Phaser.Scenes.Events.DESTROY, cleanup);

  // ── 클릭 판정 (씬 pointerup 에서 부른다) ─────────────────
  return (p) => {
    const { worldX: wx, worldY: wy } = p;
    if (menu.contains(wx, wy)) return true; // 메뉴 위 (항목은 메뉴가 처리)
    if (useGameStore.getState().spectator) return false;
    // 겹치면 앞(깊이가 큰) 고양이
    const cat = cats.filter((c) => c.visible && c.contains(wx, wy)).sort((a, b) => b.depth - a.depth)[0];
    if (cat) {
      start({ kind: 'cat', id: cat.def.id, cat });
      return true;
    }
    // 턴테이블: 걸어가지 않고 바로 음악 신청 창
    if (turntable?.contains(wx, wy)) {
      menu.close();
      gameEvents.emit('openMusic');
      return true;
    }
    if (tank?.contains(wx, wy)) {
      start({ kind: 'tank', id: TANK_ID, tank, x: tank.tankX(wx), wx, wy });
      return true;
    }
    return false;
  };
}
