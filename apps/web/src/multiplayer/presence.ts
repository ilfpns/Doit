import { CATEGORIES, type ActState, type Appearance, type Category, type Desk, type Equipped, type NameTag } from '@doit/shared';
import type { Facing, Pose } from '../game/avatar/model';

/** rooms/{방}/presence/{uid} 에 올라가는 실시간 상태. 방은 우리 반 카페 id 또는 광장(PLAZA_ROOM) */
export interface PresenceState {
  name: string;
  appearance: Appearance;
  equipped?: Equipped;
  /** 앉으면 책상에 놓이는 노트북·음료 (옛 클라이언트는 없음 → 기본값) */
  desk?: Desk;
  /** 이름 색·테두리·칭호 (산 것 중 고른 것. 옛 클라이언트는 없음 → 기본 이름표) */
  tag?: NameTag;
  col: number;
  row: number;
  facing: Facing;
  /** 이동 중 바라보는 각도 (없으면 facing) */
  angle?: number;
  /** 보낸 시각(보낸 사람 시계, ms). 받는 쪽이 이 시각에 맞춰 위치 사이를 이어 그린다 */
  t?: number;
  pose: Pose;
  seatId: string | null;
  /** 층 (0: 광장, 없으면 1층) */
  floor?: 0 | 1 | 2 | 3;
  /** 이 사람의 반 (광장에서 "민수 · 1반" 처럼 보여 준다. 옛 클라이언트는 없음) */
  classId?: string;
  state: 'idle' | 'studying' | 'break';
  category: Category | null;
  title: string | null;
  /** studyAt 시점의 인정된 작업 시간(초). 표시용 */
  studySec: number;
  studyAt: number;
  emote: { e: string; at: number } | null;
  /** 몸으로 하는 동작 (춤·기타 등). 예전 클라이언트는 모르는 필드라 그냥 무시한다 */
  act?: ActState | null;
  /** 탭을 닫고 나간 시각. 있으면 2층에서 자는 모습으로 남아 있는 것 (6시간 뒤 서버가 치움) */
  offlineAt?: number;
}

export const EMOTES = ['안녕!', '화이팅', 'ㅋㅋㅋ', '굿', '졸려', '도와줘'] as const;
export const EMOTE_MS = 3500;
export const CHAT_MAX = 80;

/** 말풍선이 떠 있는 시간: 짧은 리액션은 3.5초, 긴 채팅은 글자 수만큼 더 (최대 9초) */
export const bubbleMs = (text: string) => Math.min(9000, Math.max(EMOTE_MS, 2000 + text.length * 120));

function clock(sec: number) {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const short = (t: string, n = 14) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export interface Bubble {
  /** 평소에 보이는 짧은 문구 */
  text: string;
  /** 마우스를 올리면 보이는 긴 문구 */
  detail?: string;
}

/** 머리 위 말풍선 */
export function bubbleFor(p: Pick<PresenceState, 'state' | 'category' | 'title' | 'studySec' | 'studyAt' | 'emote'> & { pose?: Pose }, now: number): Bubble | null {
  if (p.emote && now - p.emote.at < bubbleMs(p.emote.e)) return { text: p.emote.e };
  if (p.pose === 'sleep' || p.pose === 'lie' || p.pose === 'lean') return { text: '쿨쿨…' };
  if (p.state === 'studying' && p.category) {
    // 서버와 같은 상한 안에서만 흘러가게 보인다
    const live = p.studySec + Math.min(150, Math.max(0, (now - p.studyAt) / 1000));
    const time = clock(live);
    return { text: `작업 중 ${time}`, detail: `${CATEGORIES[p.category].label} · ${short(p.title ?? '', 24)} · ${time}` };
  }
  if (p.state === 'break') return { text: '쉬는 중' };
  return null;
}
