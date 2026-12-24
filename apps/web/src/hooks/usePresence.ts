import { useEffect } from 'react';
import { onOtherTabBye, otherTabOpen, sayBye } from './tabs';
import { onChildAdded, onChildChanged, onChildRemoved, onDisconnect, onValue, ref, remove, serverTimestamp, set, update, type DatabaseReference } from 'firebase/database';
import { signOut } from 'firebase/auth';
import { PLAZA_ROOM, isCafeId, normalizeAppearance } from '@doit/shared';
import { auth, rtdb, useEmulators } from '../firebase/client';
import { buildFloor, buildLounge } from '../game/world/cafe';
import { FACING_ANGLE } from '../game/avatar/model';
import { call } from '../firebase/api';
import { useAuthStore } from '../stores/auth';
import { useGameStore } from '../stores/game';
import { useRoomStore } from '../stores/room';
import { useStudyStore } from '../stores/study';
import { bubbleFor, type PresenceState } from '../multiplayer/presence';

/** 보내는 최소 간격. 움직이면 바로 보내고, 그다음은 이 간격을 지킨다 */
const SEND_MS = 100;

/**
 * 지금 있는 실시간 방: 광장(floor 0)이면 모든 반이 같이 쓰는 PLAZA_ROOM, 아니면 우리 반 카페.
 * 반마다 방이 따로라서 다른 반 사람은 카페 안에서 안 보이고, 광장에서만 만난다.
 */
/**
 * 지금 있는 방: 광장이면 'plaza', 아니면 우리 반(어드민이 다른 반에 들어가 있으면 그 반).
 * 반이 아직 없으면(어드민이 정해 주기 전) 광장에만 있을 수 있다
 */
function roomOf(classId: string | null | undefined, floor: number, visit: string | null): string {
  if (floor === 0) return PLAZA_ROOM;
  if (isCafeId(visit)) return visit;
  return isCafeId(classId) ? classId : PLAZA_ROOM;
}

/**
 * 새로고침해도 같은 탭이면 마지막 자리를 기억한다 (sessionStorage).
 * 백그라운드 탭이 새 버전으로 새로고침되면 게임 화면이 안 떠서, 이게 없으면 작업 중인데 입구에 서 있는 걸로 보인다
 */
const LAST_KEY = 'doit:last';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const saveLast = () => {
  saveTimer = null;
  const s = useGameStore.getState();
  if (!s.pos.col && !s.pos.row) return;
  try {
    sessionStorage.setItem(LAST_KEY, JSON.stringify({ floor: s.floor, pos: s.pos, seatId: s.seatId, at: Date.now() }));
  } catch {
    /* 저장 못 해도 입구에서 시작할 뿐 */
  }
};
useGameStore.subscribe((s, p) => {
  if (s.pos === p.pos && s.seatId === p.seatId && s.floor === p.floor) return;
  // 앉기·일어나기·층 이동은 바로 저장한다 (걷다가 앉은 순간을 놓치면 "작업 중인데 의자 옆에 서 있음"이 된다)
  if (s.seatId !== p.seatId || s.floor !== p.floor || s.pos.pose !== p.pos.pose) {
    if (saveTimer) clearTimeout(saveTimer);
    saveLast();
    return;
  }
  // 걷는 중 위치는 1초에 한 번, 마지막 값은 꼭 남긴다
  saveTimer ??= setTimeout(saveLast, 1000);
});

function restoreOrSpawn() {
  const g = useGameStore.getState();
  let last: { floor: number; pos: typeof g.pos; seatId: string | null; at: number } | null = null;
  try {
    last = JSON.parse(sessionStorage.getItem(LAST_KEY) ?? 'null');
  } catch {
    last = null;
  }
  if (last && last.floor === g.floor && Date.now() - last.at < 30 * 60_000 && last.pos?.col) {
    const seated = !!last.seatId;
    useGameStore.setState({
      pos: last.pos,
      seatId: last.seatId,
      // 나중에 탭을 보면 게임 화면이 그 자리에 앉은 채로 시작한다
      ...(g.arrivedVia ? {} : { arrivedVia: 'wake' as const, wakeAt: { col: Math.floor(last.pos.col), row: Math.floor(last.pos.row), facing: last.pos.facing, seated } }),
    });
    return;
  }
  const { spawn } = buildFloor(g.floor);
  useGameStore.setState({ pos: { ...g.pos, col: spawn.col + 0.5, row: spawn.row + 0.5 } });
}

export function useRoomId(): string | null {
  const classId = useAuthStore((s) => s.profile?.classId ?? null);
  const floor = useGameStore((s) => s.floor);
  const visit = useGameStore((s) => s.visitCafe);
  return roomOf(classId, floor, visit);
}

/** useRoomId 와 같은 규칙을 훅 밖(게임 씬, 채팅 보내기)에서 쓸 때 */
export function currentRoomId(): string {
  const g = useGameStore.getState();
  return roomOf(useAuthStore.getState().profile?.classId, g.floor, g.visitCafe);
}

/**
 * 내 상태를 rooms/{방}/presence/{uid} 로 올리고, 같은 방 사람들 상태를 받는다.
 * 방이 바뀌면(광장으로 나가기·들어오기, 반 바꾸기) 예전 방에서 내 자리를 지우고 새 방에 처음부터 다시 올린다.
 */
export function usePresence(emote: PresenceState['emote']) {
  const uid = useAuthStore((s) => s.uid);
  const classId = useAuthStore((s) => s.profile?.classId ?? null);
  const roomId = useRoomId();

  // 받기
  useEffect(() => {
    if (!roomId || !uid) return;
    // 방을 옮기면 예전 방 사람들은 비우고 새 방 목록을 처음부터 받는다
    useRoomStore.setState({ others: {} });
    const room = ref(rtdb, `rooms/${roomId}/presence`);
    const put = (key: string | null, val: PresenceState | null) => {
      if (!key || key === uid) return;
      useRoomStore.setState((s) => {
        const others = { ...s.others };
        if (val) {
          // 위치만 바뀐 갱신이 대부분이다. 외형이 그대로면 예전 객체를 다시 써서, 외형을 그리는 곳(얼굴 아이콘 등)이 매번 다시 그리지 않게 한다
          const prev = s.others[key];
          const look = normalizeAppearance(val.appearance);
          others[key] = { ...val, appearance: prev && JSON.stringify(prev.appearance) === JSON.stringify(look) ? prev.appearance : look };
        }
        else delete others[key];
        return { others };
      });
    };
    const offs = [
      onChildAdded(room, (snap) => put(snap.key, snap.val())),
      onChildChanged(room, (snap) => put(snap.key, snap.val())),
      onChildRemoved(room, (snap) => put(snap.key, null)),
    ];
    return () => {
      offs.forEach((o) => o());
      useRoomStore.setState({ others: {} });
    };
  }, [roomId, uid]);

  // 보내기
  useEffect(() => {
    if (!roomId || !uid) return;
    const inPlaza = roomId === PLAZA_ROOM;
    const me = ref(rtdb, `rooms/${roomId}/presence/${uid}`);
    // 광장에 있을 때만: 탭을 닫으면 우리 반 카페 2층에서 자는 모습으로 남길 자리
    const home = inPlaza && classId ? ref(rtdb, `rooms/${classId}/presence/${uid}`) : null;
    myPresence = me;
    myHome = home;
    // 마지막으로 보낸 값 (필드별 JSON). 바뀐 필드만 보낸다
    let sent: Record<string, string> | null = null;
    let sentAt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const snapshot = (): PresenceState => {
      // 게임 화면이 아직 안 떴으면(백그라운드 탭에서 열면 브라우저가 화면을 멈춰 둔다) 위치가 처음 값 (0,0) 이다.
      // 그대로 보내면 남들 화면에서 뒤쪽 벽 모서리에 떠 보이니, 새로고침 전 자리(앉아서 작업 중이었으면 그 자리)로, 없으면 그 층 입구로
      if (!useGameStore.getState().pos.col && !useGameStore.getState().pos.row) restoreOrSpawn();
      const g = useGameStore.getState();
      const sess = useStudyStore.getState().session;
      return {
        t: Date.now(),
        name: g.name,
        appearance: g.appearance,
        equipped: g.equipped,
        desk: g.desk,
        tag: g.tag,
        classId: classId ?? undefined,
        col: Math.round(g.pos.col * 100) / 100,
        row: Math.round(g.pos.row * 100) / 100,
        facing: g.pos.facing,
        angle: Math.round(g.pos.angle * 1000) / 1000,
        pose: g.pos.pose,
        seatId: g.seatId,
        floor: g.floor,
        state: !sess ? 'idle' : sess.status === 'active' ? 'studying' : 'break',
        category: sess?.category ?? null,
        title: sess?.title ?? null,
        studySec: sess?.validSec ?? 0,
        studyAt: sess?.lastBeat.toMillis() ?? 0,
        emote: emoteRef.current,
        act: g.act,
      };
    };
    const flush = () => {
      timer = null;
      const s = snapshot();
      const now: Record<string, string> = {};
      for (const [k, v] of Object.entries(s)) now[k] = JSON.stringify(v ?? null);
      sentAt = Date.now();
      if (!sent) {
        sent = now;
        // RTDB 는 undefined 값을 받으면 예외를 던진다 (반이 없으면 classId 가 비어 있다). 빈 값은 빼고 보낸다
        set(me, Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined))).catch(() => {});
        return;
      }
      // 바뀐 필드만 (위치만 바뀌면 몇십 바이트). 시각(t)은 다른 게 바뀌었을 때만 같이 보낸다
      const changed: Record<string, unknown> = {};
      for (const k of Object.keys(now)) if (k !== 't' && now[k] !== sent[k]) changed[k] = (s as unknown as Record<string, unknown>)[k] ?? null;
      if (!Object.keys(changed).length) return;
      changed.t = s.t;
      sent = now;
      update(me, changed).catch(() => {});
    };
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(flush, Math.max(0, SEND_MS - (Date.now() - sentAt)));
    };

    // 광장에서 탭을 닫을 때 우리 반 카페에 남길 모습 (이름·외형 등 전부 + 2층에서 잠)
    const homeKey = (g: ReturnType<typeof useGameStore.getState>) => JSON.stringify([g.name, g.appearance, g.equipped, g.desk, g.tag]);
    let armedKey = '';
    let alive = true;
    const armHome = () => {
      if (!home) return Promise.resolve();
      armedKey = homeKey(useGameStore.getState());
      // 같은 자리에 걸어 둔 예전 것을 풀고 새로 건다 (마지막 것만 남게).
      // 그사이 방을 떠났으면(안으로 들어감) 다시 걸지 않는다: 카페 안에서는 보통 경로가 따로 건다
      const od = onDisconnect(home);
      return od
        .cancel()
        .then(() => (alive ? od.set({ ...snapshot(), ...sleepSpot() }) : undefined))
        .catch(() => {});
    };
    // 재접속할 때마다 onDisconnect 를 다시 건다.
    // 카페: 탭을 닫으면 사라지는 대신 2층 빈자리에서 잔다.
    // 광장: 광장에서는 사라지고, 우리 반 카페 2층에서 자는 모습으로 남는다.
    const offConn = onValue(ref(rtdb, '.info/connected'), (snap) => {
      if (snap.val() !== true) return;
      const armMe = inPlaza ? onDisconnect(me).remove() : onDisconnect(me).update(sleepSpot());
      Promise.all([armMe, armHome()])
        .catch(() => {})
        .then(() => {
          // 그사이 방을 떠났으면 예전 방에 다시 쓰지 않는다 (유령 방지)
          if (!alive) return;
          sent = null;
          flush();
        });
    });
    const offGame = useGameStore.subscribe((g, prev) => {
      schedule();
      // 광장에 있는 동안 이름·외형·장비·책상이 바뀌면 카페에 남길 모습도 다시 건다 (드물다)
      if (home && (g.name !== prev.name || g.appearance !== prev.appearance || g.equipped !== prev.equipped || g.desk !== prev.desk || g.tag !== prev.tag) && homeKey(g) !== armedKey) armHome();
    });
    const offStudy = useStudyStore.subscribe(schedule);
    // 같은 계정의 다른 탭이 닫히면 그 탭이 남긴 "자러 감"을 덮어쓴다 (서버가 끊김을 처리하는 시점이 조금 늦을 수 있어 몇 번)
    const resend = () => {
      if (!alive) return;
      sent = null;
      flush();
    };
    const offBye = onOtherTabBye(() => [0, 1500, 4000].forEach((ms) => setTimeout(resend, ms)));
    emitEmote = schedule;
    flush();

    return () => {
      alive = false;
      offConn();
      offGame();
      offStudy();
      offBye();
      if (timer) clearTimeout(timer);
      emitEmote = null;
      if (myPresence === me) myPresence = null;
      if (myHome === home) myHome = null;
      // 이 방을 떠난다: 걸어 둔 onDisconnect 를 풀고(다음 방에서 새로 건다) 내 자리를 지운다
      onDisconnect(me).cancel().catch(() => {});
      if (home) onDisconnect(home).cancel().catch(() => {});
      remove(me).catch(() => {});
    };
  }, [roomId, classId, uid]);

  emoteRef.current = emote;
  useEffect(() => {
    emitEmote?.();
  }, [emote]);
}

const emoteRef: { current: PresenceState['emote'] } = { current: null };

/** 연결이 끊기면 남길 모습: 2층 빈자리(소파·빈백·책상)에서 잠 */
function sleepSpot() {
  const lounge = buildLounge();
  const taken = new Set(
    Object.values(useRoomStore.getState().others)
      .filter((o) => (o.floor ?? 1) === 2)
      .map((o) => `${Math.floor(o.col)},${Math.floor(o.row)}`),
  );
  const free = lounge.seats.filter((s) => !taken.has(`${s.col},${s.row}`));
  const s = free[Math.floor(Math.random() * free.length)] ?? lounge.seats[0]!;
  return {
    floor: 2,
    col: s.col + 0.5,
    row: s.row + 0.5,
    facing: s.facing,
    angle: FACING_ANGLE[s.facing],
    pose: s.rest ?? 'sleep',
    seatId: s.id,
    state: 'idle',
    category: null,
    title: null,
    emote: null,
    act: null,
    offlineAt: serverTimestamp(),
  };
}
let myPresence: DatabaseReference | null = null;
/** 광장에 있을 때 탭을 닫으면 자는 모습을 남길 우리 반 카페 자리 */
let myHome: DatabaseReference | null = null;

/**
 * 로그아웃: 로그인 상태일 때 먼저 내 자리 표시를 지우고, 진행 중인 작업은 정상 종료한다.
 * (signOut 뒤에는 권한이 없어서 지울 수 없어 유령 캐릭터가 남는다)
 */
export async function leaveAndSignOut() {
  const sess = useStudyStore.getState().session;
  if (sess && sess.status !== 'done') await call('endSession', { sessionId: sess.id }).catch(() => {});
  // 걸어 둔 onDisconnect(2층에서 자기)도 풀어야 로그아웃 뒤에 자는 모습이 새로 생기지 않는다
  for (const r of [myPresence, myHome]) {
    if (!r) continue;
    await onDisconnect(r).cancel().catch(() => {});
    await remove(r).catch(() => {});
  }
  myPresence = null;
  myHome = null;
  await signOut(auth);
}
let emitEmote: (() => void) | null = null;

/** 내 말풍선 문구를 1초마다 계산해서 게임 스토어에 넣는다 */
export function useMyBubble(emote: PresenceState['emote']) {
  useEffect(() => {
    const tick = () => {
      const sess = useStudyStore.getState().session;
      const g = useGameStore.getState();
      // 친구들 머리 위와 똑같이 내 작업 시간도 보여 준다
      const text = bubbleFor(
        {
          pose: g.seatId && g.floor === 2 ? 'sleep' : undefined,
          state: !sess ? 'idle' : sess.status === 'active' ? 'studying' : 'break',
          category: sess?.category ?? null,
          title: sess?.title ?? null,
          studySec: sess?.validSec ?? 0,
          studyAt: sess?.lastBeat.toMillis() ?? 0,
          emote,
        },
        Date.now(),
      );
      const prev = useGameStore.getState().myBubble;
      if (prev?.text !== text?.text || prev?.detail !== text?.detail) useGameStore.setState({ myBubble: text });
    };
    tick();
    const t = setInterval(tick, 1000);
    const off = useGameStore.subscribe((s, prev) => {
      if (s.seatId !== prev.seatId || s.floor !== prev.floor) tick();
    });
    // 작업을 시작·멈추면 1초 기다리지 않고 바로 바꾼다
    const offStudy = useStudyStore.subscribe((s, prev) => s.session?.status !== prev.session?.status && tick());
    return () => {
      clearInterval(t);
      off();
      offStudy();
    };
  }, [emote]);
}

/** 탭을 닫으면 작업을 멈춘다 (브라우저가 닫히는 중에도 보내지는 sendBeacon, 토큰은 미리 받아 둔다) */
export function usePauseOnLeave() {
  useEffect(() => {
    let token: string | null = null;
    const refresh = () =>
      auth.currentUser
        ?.getIdToken()
        .then((t) => (token = t))
        .catch(() => {});
    refresh();
    const t = setInterval(refresh, 10 * 60_000);
    const onHide = () => {
      // 다른 Doit 탭이 열려 있으면 작업은 그 탭에서 계속된다
      const others = otherTabOpen();
      sayBye();
      if (others) return;
      const sess = useStudyStore.getState().session;
      if (!token || sess?.status !== 'active') return;
      navigator.sendBeacon(LEAVE_URL, JSON.stringify({ token, sessionId: sess.id }));
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(t);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);
}

const PROJECT = import.meta.env.VITE_FB_PROJECT_ID || 'demo-doit';
const LEAVE_URL = useEmulators
  ? `http://127.0.0.1:5001/${PROJECT}/asia-northeast3/pauseOnLeave`
  : `https://asia-northeast3-${PROJECT}.cloudfunctions.net/pauseOnLeave`;
