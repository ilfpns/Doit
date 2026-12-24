import { onChildAdded, onChildChanged, onChildRemoved, onDisconnect, onValue, ref, runTransaction, serverTimestamp, type DataSnapshot } from 'firebase/database';
import { rtdb } from '../firebase/client';

/**
 * 고양이·어항 상호작용 잠금: rooms/{방}/interact/{대상 id}
 *
 * 한 대상(고양이 한 마리, 어항)은 한 번에 한 사람만. 잠금을 잡은 사람이 반응(하트·츄르·먹이)을 일으키고,
 * 같은 방 모두가 이 값을 받아서 같은 반응을 본다.
 * - busy 까지: 반응 중 ("OO님이 하는 중")
 * - until 까지: 쿨타임. 이 시각이 지나면 누구나 다시 잡을 수 있다 (규칙도 until < now 면 덮어쓰기 허용)
 * 시각은 모두 서버 시계(ms). 내 시계와의 차이는 .info/serverTimeOffset 으로 맞춘다.
 */
export type InteractKind = 'pet' | 'treat' | 'feed';

export interface InteractLock {
  uid: string;
  name: string;
  kind: InteractKind;
  /** 잡은 시각 (서버) */
  at: number;
  /** 반응이 끝나는 시각 (서버) */
  busy: number;
  /** 다시 잡을 수 있는 시각 (서버) */
  until: number;
  /** 잡은 사람이 서 있던 곳 (고양이가 그쪽을 본다) */
  col: number;
  row: number;
  /** 어항: 먹이를 뿌릴 어항 안 x (월드 유닛) */
  x?: number;
  /** 츄르: 서버가 코인을 받은 시각 (payChuru 가 적는다. 반응은 이때부터, busy·until 도 이 기준으로 다시 잡힌다) */
  paidAt?: number;
}

let offset = 0;
let offsetOff: (() => void) | null = null;
/** 서버 시계 기준 지금 (ms) */
export function serverNow() {
  if (!offsetOff) offsetOff = onValue(ref(rtdb, '.info/serverTimeOffset'), (s) => (offset = Number(s.val()) || 0));
  return Date.now() + offset;
}
/** 서버 시각 → 내 시계 */
export const toLocal = (serverMs: number) => serverMs - offset;

const path = (roomId: string, targetId: string) => `rooms/${roomId}/interact/${targetId}`;

/** 지금 잡을 수 있나 (없거나 until 이 지났으면) */
export const isFree = (lock: InteractLock | null | undefined, now = serverNow()) => !lock || lock.until < now;

/**
 * 잠금 잡기. 다른 사람이 잡고 있거나 쿨타임 중이면 null.
 * 잡으면 끊길 때 지워지게 걸어 두고, until 이 지나면 (아직 내 것이면) 스스로 지운다.
 */
export async function claimInteract(
  roomId: string,
  targetId: string,
  me: { uid: string; name: string },
  kind: InteractKind,
  busyMs: number,
  cooldownMs: number,
  at: { col: number; row: number; x?: number },
): Promise<InteractLock | null> {
  const r = ref(rtdb, path(roomId, targetId));
  try {
    const res = await runTransaction(
      r,
      (cur: InteractLock | null) => {
        const now = serverNow();
        if (!isFree(cur, now)) return; // 그대로 둠 (취소)
        const next: Record<string, unknown> = {
          uid: me.uid,
          name: me.name.slice(0, 12),
          kind,
          at: serverTimestamp(),
          busy: Math.round(now + busyMs),
          until: Math.round(now + Math.max(busyMs, cooldownMs)),
          col: Math.round(at.col * 100) / 100,
          row: Math.round(at.row * 100) / 100,
        };
        if (at.x !== undefined) next.x = Math.round(at.x * 10) / 10;
        return next;
      },
      // 서버가 받아 준 뒤에만 이벤트가 오게 (경합에서 진 쪽이 잠깐 반응을 보이지 않게)
      { applyLocally: false },
    );
    if (!res.committed) return null;
    const lock = res.snapshot.val() as InteractLock | null;
    if (!lock || lock.uid !== me.uid) return null;
    onDisconnect(r).remove().catch(() => {});
    const left = Math.max(0, lock.until - serverNow()) + 200;
    setTimeout(() => releaseInteract(roomId, targetId, me.uid, lock.at), left);
    return lock;
  } catch {
    return null;
  }
}

/** 아직 내가 잡은 그 잠금이면 지운다 (그사이 다른 사람이 새로 잡았으면 두고) */
export function releaseInteract(roomId: string, targetId: string, uid: string, at: number) {
  const r = ref(rtdb, path(roomId, targetId));
  runTransaction(r, (cur: InteractLock | null) => {
    if (!cur) return null;
    if (cur.uid !== uid || cur.at !== at) return; // 남의 것 / 새 잠금: 그대로
    return null;
  })
    .then(() => onDisconnect(r).cancel())
    .catch(() => {});
}

/** 방의 잠금들을 받는다. 바뀔 때마다 (대상 id, 값 또는 null) */
export function watchInteracts(roomId: string, cb: (targetId: string, lock: InteractLock | null) => void) {
  serverNow(); // 시계 차이 받기 시작
  const root = ref(rtdb, `rooms/${roomId}/interact`);
  const put = (s: DataSnapshot) => s.key && cb(s.key, (s.val() as InteractLock | null) ?? null);
  const offs = [
    onChildAdded(root, put),
    onChildChanged(root, put),
    onChildRemoved(root, (s) => s.key && cb(s.key, null)),
  ];
  return () => offs.forEach((o) => o());
}
