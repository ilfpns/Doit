import { useEffect, useMemo, useState } from 'react';
import { collection, documentId, getDocs, limit, query, where } from 'firebase/firestore';
import { CAFES, cafeOf, dateKeyKST, isCafeId, normalizeAppearance, type CafeId } from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { db } from '../../firebase/client';
import type { UserDoc } from '../../firebase/types';
import type { PresenceState } from '../../multiplayer/presence';
import { useAuthStore } from '../../stores/auth';
import { useGameStore } from '../../stores/game';
import { useRoomStore } from '../../stores/room';
import { useStudyStore } from '../../stores/study';
import { AvatarCanvas } from '../AvatarCanvas';
import { AutoDetectBody, useAutoDetectFirstOpen } from './AutoDetectCard';

type Tab = 'people' | 'auto';

/**
 * 오른쪽 위: 접힌 상태에선 "N명" 버튼만, 누르면 인원 / 자동 감지 탭.
 * 처음 들어온 사람에게는 한 번 자동 감지 탭을 열어 권한을 안내한다.
 */
export function SidePanel() {
  const { firstTime, markSeen } = useAutoDetectFirstOpen();
  const [open, setOpen] = useState(firstTime);
  const [tab, setTab] = useState<Tab>(firstTime ? 'auto' : 'people');
  const online = useRoomStore((s) => Object.values(s.others).filter((o) => !o.offlineAt).length) + 1;

  const close = () => {
    setOpen(false);
    markSeen();
  };

  if (!open)
    return (
      <button
        onClick={() => {
          setTab('people');
          setOpen(true);
        }}
        className="panel pointer-events-auto flex items-center gap-2 px-3 py-1.5 text-xs text-muted outline-none hover:text-text"
        title="지금 같은 곳(우리 반 카페 또는 광장)에 있는 사람"
      >
        <i className="h-1.5 w-1.5 rounded-full bg-ok shadow-[0_0_6px_#7ad38c]" />
        {online}명
      </button>
    );

  return (
    <div className="panel pointer-events-auto w-[min(88vw,300px)] px-4 py-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {(
            [
              ['people', `인원 ${online}`],
              ['auto', '자동 감지'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`rounded-[3px] px-2 py-1 text-[12px] outline-none ${tab === k ? 'bg-white/10 text-text' : 'text-dim hover:text-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button onClick={close} className="text-xs text-dim outline-none hover:text-muted">
          닫기
        </button>
      </div>
      <div className="mt-2.5">{tab === 'people' ? <People /> : <AutoDetectBody />}</div>
    </div>
  );
}

interface Row {
  uid: string;
  name: string;
  /** 다른 반 사람이면 반 이름 (광장에서 "민수 · 1반") */
  cls?: string;
  appearance: ReturnType<typeof normalizeAppearance>;
  level: number | null;
  streak: number | null;
  status: string;
  tone: 'work' | 'rest' | 'sleep' | 'here' | 'off';
  me: boolean;
}

function statusOf(p: Pick<PresenceState, 'state' | 'pose' | 'floor' | 'offlineAt'>): Pick<Row, 'status' | 'tone'> {
  if (p.offlineAt) return { status: '나감 · 2층에서 자는 중', tone: 'off' };
  if (p.pose === 'sleep' || p.pose === 'lie' || p.pose === 'lean') return { status: '자는 중', tone: 'sleep' };
  if (p.state === 'studying') return { status: '작업 중', tone: 'work' };
  if (p.state === 'break') return { status: '쉬는 중', tone: 'rest' };
  const floor = p.floor ?? 1;
  return { status: floor === 0 ? '광장에 있음' : floor === 2 ? '2층에 있음' : floor === 3 ? '회의룸에 있음' : '카페에 있음', tone: 'here' };
}

const TONE: Record<Row['tone'], string> = {
  work: 'bg-ok shadow-[0_0_6px_#7ad38c]',
  rest: 'bg-[#ffba78]',
  sleep: 'bg-[#8aa0d8]',
  here: 'bg-white/50',
  off: 'bg-white/15',
};

/**
 * 우리 반 멤버 전체 + 지금 같은 방(우리 반 카페 또는 광장)에 있는 사람.
 * 접속한 사람 먼저(작업 중 → 쉬는 중 → 자는 중), 그다음 오프라인. 광장의 다른 반 사람은 "· 1반" 처럼 반을 붙인다
 */
function People() {
  const { uid: myUid, profile, clazz } = useAuthStore();
  // 사람이 걸을 때마다(초당 수십~수백 번) 목록 전체를 다시 그리지 않게, 목록에 보이는 값만 모아 비교한다
  const listKey = useRoomStore((s) => Object.entries(s.others).map(([u, p]) => `${u}|${p.name}|${p.state}|${p.pose === 'sleep' || p.pose === 'lie' || p.pose === 'lean'}|${p.floor}|${p.offlineAt ?? ''}|${p.classId ?? ''}|${p.appearance.skin}${p.appearance.hair}${p.appearance.hairStyle}${p.appearance.top}${p.appearance.bottom}`).join(';'));
  const others = useMemo(() => useRoomStore.getState().others, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const myPose = useGameStore((s) => s.pos.pose);
  const myFloor = useGameStore((s) => s.floor);
  const mySess = useStudyStore((s) => s.session?.status);
  const [users, setUsers] = useState<Record<string, UserDoc>>({});
  const [openUid, setOpenUid] = useState<string | null>(null);
  const admin = useAuthStore((s) => s.admin);
  const [reload, setReload] = useState(0);

  // 멤버 프로필(레벨·연속 기록)은 열 때 한 번 읽는다 (30명씩 나눠서). 어드민은 가입한 사람 전부
  const memberKey = (clazz?.memberUids ?? []).join(',');
  useEffect(() => {
    let alive = true;
    (async () => {
      const out: Record<string, UserDoc> = {};
      if (admin) {
        const snap = await getDocs(query(collection(db, 'users'), limit(500))).catch(() => null);
        snap?.forEach((d) => (out[d.id] = d.data() as UserDoc));
      } else {
        const ids = clazz?.memberUids ?? [];
        for (let i = 0; i < ids.length; i += 30) {
          const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', ids.slice(i, i + 30)))).catch(() => null);
          snap?.forEach((d) => (out[d.id] = d.data() as UserDoc));
        }
      }
      if (alive) setUsers(out);
    })();
    return () => {
      alive = false;
    };
  }, [memberKey, admin, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const list: Row[] = [];
    const seen = new Set<string>();
    if (myUid && profile) {
      seen.add(myUid);
      list.push({
        uid: myUid,
        name: profile.name,
        appearance: normalizeAppearance(profile.appearance),
        level: profile.level,
        streak: profile.streak,
        me: true,
        ...statusOf({ state: mySess === 'active' ? 'studying' : mySess === 'paused' ? 'break' : 'idle', pose: myPose, floor: myFloor }),
      });
    }
    for (const [uid, p] of Object.entries(others)) {
      seen.add(uid);
      const u = users[uid];
      const cid = p.classId ?? u?.classId;
      const cls = cid && cid !== profile?.classId ? cafeOf(cid)?.short : undefined;
      list.push({ uid, name: p.name, cls, appearance: p.appearance, level: u?.level ?? null, streak: u?.streak ?? null, me: false, ...statusOf(p) });
    }
    for (const [uid, u] of Object.entries(users)) {
      if (seen.has(uid)) continue;
      // 내가 광장에 있으면 카페 안에 있는 친구는 안 보이므로 오프라인이라고 단정하지 않는다
      // 지금 없는 반 id(예전 구조)도 반 없음으로 본다
      const valid = isCafeId(u.classId);
      const cls = valid && u.classId !== profile?.classId ? cafeOf(u.classId)?.short : admin && !valid ? '반 없음' : undefined;
      // 우리 반 친구는 접속 안 해도 2층에서 자고 있다 (sleepers.ts)
      const sameClass = valid && u.classId === profile?.classId;
      list.push({ uid, name: u.name, cls, appearance: normalizeAppearance(u.appearance), level: u.level, streak: u.streak, me: false, status: sameClass ? '나감 · 2층에서 자는 중' : myFloor === 0 ? '광장에 없음' : '오프라인', tone: 'off' });
    }
    const order: Row['tone'][] = ['work', 'rest', 'here', 'sleep', 'off'];
    return list.sort((a, b) => Number(b.me) - Number(a.me) || order.indexOf(a.tone) - order.indexOf(b.tone) || a.name.localeCompare(b.name));
  }, [myUid, profile, others, users, myPose, myFloor, mySess, admin]);

  const today = useTodaySec(rows.map((r) => r.uid));

  return (
    <ul className="-mx-1 max-h-[min(60vh,420px)] space-y-0.5 overflow-y-auto">
      {rows.map((r) => (
        <li key={r.uid}>
          <button
            onClick={() => setOpenUid(openUid === r.uid ? null : r.uid)}
            className={`flex w-full items-center gap-2.5 rounded-[4px] px-1 py-1 text-left outline-none hover:bg-white/[0.05] ${r.tone === 'off' ? 'opacity-55' : ''}`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[4px] bg-black/25">
              <AvatarCanvas appearance={r.appearance} size={34} crop="face" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5">
                <span className="truncate text-[13px] text-text">
                  {r.name}
                  {r.cls && <span className="text-muted"> · {r.cls}</span>}
                </span>
                {r.me && <span className="text-[10px] text-[#ffba78]">나</span>}
                {r.level !== null && <span className="text-[10px] text-dim">Lv.{r.level}</span>}
              </span>
              <span className="flex items-center gap-1.5 text-[11px] text-muted">
                <i className={`h-1.5 w-1.5 rounded-full ${TONE[r.tone]}`} />
                {r.status}
              </span>
            </span>
            {/* 오늘 공부한 시간 */}
            <span className={`shrink-0 text-right text-[12px] tabular-nums ${today[r.uid] ? 'text-text' : 'text-dim'}`} title="오늘 공부 시간">
              {fmtDur(today[r.uid] ?? 0)}
            </span>
          </button>
          {openUid === r.uid && (
            <div className="mx-1 mb-1 flex gap-4 rounded-[4px] bg-black/20 px-3 py-2 text-[11px] text-muted">
              <span>레벨 {r.level ?? '-'}</span>
              <span>연속 {r.streak ?? 0}일</span>
              {users[r.uid] && <span>스탯 합 {Object.values(users[r.uid]!.stats ?? {}).reduce((a, b) => a + b, 0)}</span>}
            </div>
          )}
          {openUid === r.uid && admin && <AssignClass uid={r.uid} me={r.me} name={r.name} current={(() => {
            const c = users[r.uid]?.classId ?? (r.me ? profile?.classId : null);
            return isCafeId(c) ? c : null;
          })()} onDone={() => setReload((n) => n + 1)} />}
        </li>
      ))}
    </ul>
  );
}

/** 3시간 12분 / 45분 / - */
function fmtDur(sec: number) {
  const m = Math.floor(sec / 60);
  if (m < 1) return '-';
  const h = Math.floor(m / 60);
  return h ? `${h}시간 ${m % 60}분` : `${m}분`;
}

/** 여러 사람의 오늘 공부 시간(초). 1분마다 다시 읽는다 (작업 기록은 1분마다 쌓인다) */
function useTodaySec(uids: string[]) {
  const key = [...uids].sort().join(',');
  const [map, setMap] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const ids = key ? key.split(',') : [];
      const day = dateKeyKST(Date.now());
      const out: Record<string, number> = {};
      for (let i = 0; i < ids.length; i += 30) {
        const snap = await getDocs(query(collection(db, 'dailyStats'), where(documentId(), 'in', ids.slice(i, i + 30).map((u) => `${u}_${day}`)))).catch(() => null);
        snap?.forEach((d) => (out[d.id.slice(0, d.id.lastIndexOf('_'))] = (d.get('totalSec') as number) ?? 0));
      }
      if (alive) setMap(out);
    };
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key]);
  return map;
}

/** 어드민: 이 사람의 반 정하기 (미정이면 광장만) */
function AssignClass({ uid, me, name, current, onDone }: { uid: string; me: boolean; name: string; current: string | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 중복 가입 정리: 한 번 더 눌러야 지운다 (되돌릴 수 없음, 작업 기록은 남음)
  const remove = async () => {
    if (!confirmDelete) return setConfirmDelete(true);
    setBusy(true);
    setError(null);
    try {
      await call('deleteUserAccount', { uid });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };
  const set = async (classId: CafeId | null) => {
    if (classId === current) return;
    setBusy(true);
    setError(null);
    try {
      await call('setUserClass', { uid, classId });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-1 mb-1.5 rounded-[4px] bg-black/20 px-3 py-2">
      <div className="mb-1.5 text-[10px] text-dim">반 정하기 (어드민)</div>
      <div className="flex flex-wrap gap-1">
        {[null, ...CAFES.map((c) => c.id)].map((id) => (
          <button
            key={id ?? 'none'}
            disabled={busy}
            onClick={() => set(id)}
            className={`rounded-[3px] px-2 py-0.5 text-[11px] outline-none ${id === current ? 'bg-[#ffba78] text-[#2a160c]' : 'bg-white/[0.06] text-muted hover:text-text'}`}
          >
            {id ? cafeOf(id)!.short : '미정'}
          </button>
        ))}
      </div>
      {!me && (
        <button
          disabled={busy}
          onClick={remove}
          onBlur={() => setConfirmDelete(false)}
          className={`mt-2 rounded-[3px] px-2 py-0.5 text-[11px] outline-none ${confirmDelete ? 'bg-bad/80 text-white' : 'text-dim hover:text-bad'}`}
        >
          {confirmDelete ? `정말 ${name} 계정을 지울까요? 한 번 더 누르기` : '계정 지우기 (중복 가입 정리)'}
        </button>
      )}
      {error && <p className="mt-1 text-[10px] text-bad">{error}</p>}
    </div>
  );
}
