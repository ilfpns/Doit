import { useEffect } from 'react';
import { create } from 'zustand';
import { collection, doc, documentId, getDoc, getDocs, query, where } from 'firebase/firestore';
import { normalizeAppearance, normalizeTag, type Appearance, type Equipped, type NameTag } from '@doit/shared';
import { db } from '../firebase/client';
import { FACING_ANGLE } from '../game/avatar/model';
import { buildLounge } from '../game/world/cafe';
import { useAuthStore } from '../stores/auth';
import { useGameStore } from '../stores/game';
import type { PresenceState } from './presence';

/**
 * 한 번이라도 들어왔던 우리 반 친구가 지금 접속해 있지 않으면 2층 라운지에서 자는 모습으로 보여 준다.
 * 탭을 닫을 때의 처리(onDisconnect)에 기대지 않아서, 예전 버전으로 나갔거나 로그아웃한 사람도 보인다.
 * 자리는 uid 순서로 정해서 모두의 화면에서 같은 자리에 있다. 2층 자리가 모자라면 넘치는 사람은 안 그린다.
 */
interface Member {
  name: string;
  appearance: Appearance;
  equipped?: Equipped;
  tag?: NameTag;
}

export const useMembersStore = create<{ members: Record<string, Member> }>(() => ({ members: {} }));

/** 우리 반 멤버의 이름·외형을 읽어 둔다 (반이 바뀌거나 멤버가 바뀔 때, 그리고 10분마다) */
export function useClassMembers() {
  const memberKey = useAuthStore((s) => (s.clazz?.memberUids ?? []).join(','));
  // 어드민이 다른 반에 들어가 있으면 그 반 멤버 (반 문서는 어드민도 읽을 수 있다)
  const visit = useGameStore((s) => s.visitCafe);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      let ids = memberKey ? memberKey.split(',') : [];
      if (visit) {
        const c = await getDoc(doc(db, 'classes', visit)).catch(() => null);
        ids = (c?.get('memberUids') as string[] | undefined) ?? [];
      }
      const out: Record<string, Member> = {};
      for (let i = 0; i < ids.length; i += 30) {
        const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', ids.slice(i, i + 30)))).catch(() => null);
        snap?.forEach((d) => {
          const u = d.data() as { name?: string; appearance?: Appearance; equipped?: Equipped; tag?: NameTag; tagOwned?: string[] };
          if (u.name) out[d.id] = { name: u.name, appearance: normalizeAppearance(u.appearance), equipped: u.equipped, tag: normalizeTag(u.tag, u.tagOwned ?? []) };
        });
      }
      if (alive) useMembersStore.setState({ members: out });
    };
    load();
    const t = setInterval(load, 10 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [memberKey, visit]);
}

/** 접속해 있지 않은 우리 반 친구들을 2층 빈자리에 자는 모습으로 (접속자처럼 쓸 수 있게) */
let loungeCache: ReturnType<typeof buildLounge> | null = null;

export function sleepersFor(members: Record<string, Member>, others: Record<string, PresenceState>, myUid: string | null): Record<string, PresenceState> {
  const lounge = (loungeCache ??= buildLounge()); // 자리 목록만 쓰니 한 번만 만든다 (presence 갱신마다 불린다)
  // 지금 2층에 실제로 있는 사람이 쓰는 칸은 비워 둔다
  const taken = new Set(
    Object.values(others)
      .filter((o) => (o.floor ?? 1) === 2)
      .map((o) => `${Math.floor(o.col)},${Math.floor(o.row)}`),
  );
  const free = lounge.seats.filter((s) => !taken.has(`${s.col},${s.row}`));
  const out: Record<string, PresenceState> = {};
  const absent = Object.keys(members)
    .filter((uid) => uid !== myUid && !others[uid])
    .sort();
  absent.forEach((uid, i) => {
    const seat = free[i];
    if (!seat) return;
    const m = members[uid]!;
    out[uid] = {
      name: m.name,
      appearance: m.appearance,
      equipped: m.equipped,
      tag: m.tag,
      col: seat.col + 0.5,
      row: seat.row + 0.5,
      facing: seat.facing,
      angle: FACING_ANGLE[seat.facing],
      pose: seat.rest ?? 'sleep',
      seatId: seat.id,
      floor: 2,
      state: 'idle',
      category: null,
      title: null,
      studySec: 0,
      studyAt: 0,
      emote: null,
      offlineAt: 1,
    };
  });
  return out;
}
