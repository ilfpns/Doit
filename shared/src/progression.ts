import { CATEGORIES, STATS, type Category, type Stat } from './subjects';
import { CAFE_BUFF_CAP } from './cafeMenu';

/** 레벨 lv → lv+1 에 필요한 XP. 1분 공부 = 1 XP 기준. */
export function xpToNext(lv: number): number {
  return Math.round(60 * Math.pow(lv, 1.5));
}

/** 누적 XP로부터 현재 레벨과 레벨 내 진행도를 계산한다. */
export function levelFromXp(totalXp: number): { level: number; xpInLevel: number; xpNeeded: number } {
  let level = 1;
  let remaining = Math.max(0, Math.floor(totalXp));
  while (remaining >= xpToNext(level)) {
    remaining -= xpToNext(level);
    level++;
  }
  return { level, xpInLevel: remaining, xpNeeded: xpToNext(level) };
}

/** 작업으로 오르는 스탯 레벨. 누적 분 기준: 10분→1, 40분→2, 90분→3 … (갈수록 느려짐) */
export function statLevelFromMinutes(minutes: number): number {
  return Math.floor(Math.sqrt(Math.max(0, minutes) / 10));
}

/** 표시되는 최종 스탯 = 공부로 오른 스탯 + 레벨업 포인트로 찍은 스탯 */
export function totalStat(stat: Stat, p: Pick<Progress, 'stats' | 'statXp'>): number {
  return statLevelFromMinutes(p.statXp[stat] ?? 0) + (p.stats[stat] ?? 0);
}

export const HEARTBEAT_INTERVAL_SEC = 60;
/** 백그라운드 탭은 타이머가 1분 단위로 묶일 수 있어서 넉넉히 잡는다 */
export const HEARTBEAT_MAX_CREDIT_SEC = 150;
export const DAILY_CAP_SEC = 14 * 3600;
export const GROUP_BONUS_MIN_PEOPLE = 3;
export const GROUP_BONUS_MULTIPLIER = 1.2;
export const ITEM_BUFF_CAP = 0.2;
export const FREE_POINTS_PER_LEVEL = 3;
/** 집중력 1당 XP +1%, 최대 +20% */
export const FOCUS_BONUS_PER_POINT = 0.01;
export const FOCUS_BONUS_CAP = 0.2;
/** 하루 첫 공부 시 연속 출석 보너스 코인 = 10 × min(streak, 7) */
export const STREAK_COIN_UNIT = 10;
export const STREAK_COIN_MAX_DAYS = 7;

export interface Progress {
  level: number;
  xp: number;
  coins: number;
  freePoints: number;
  /** 포인트로 찍은 스탯 */
  stats: Record<Stat, number>;
  /** 스탯별 누적 공부 분 */
  statXp: Record<Stat, number>;
  streak: number;
  lastStudyDate: string | null;
}

export function emptyProgress(): Progress {
  const zeros = Object.fromEntries(STATS.map((s) => [s, 0])) as Record<Stat, number>;
  return { level: 1, xp: 0, coins: 0, freePoints: 0, stats: { ...zeros }, statXp: { ...zeros }, streak: 0, lastStudyDate: null };
}

export function prevDateKey(dateKey: string): string {
  const y = Number(dateKey.slice(0, 4));
  const m = Number(dateKey.slice(4, 6));
  const d = Number(dateKey.slice(6, 8));
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`;
}

export interface XpBonuses {
  focusStat: number;
  /** 같은 반에서 지금 같이 공부 중인 인원 (나 포함) */
  groupSize: number;
  /** 장비 버프 합 (M5) */
  itemBuff?: number;
  /** 카페 메뉴 버프 (효과 중일 때만, cafeBuffAt) */
  cafeBuff?: number;
}

export function xpMultiplier({ focusStat, groupSize, itemBuff = 0, cafeBuff = 0 }: XpBonuses): number {
  const focus = Math.min(focusStat * FOCUS_BONUS_PER_POINT, FOCUS_BONUS_CAP);
  const item = Math.min(itemBuff, ITEM_BUFF_CAP);
  const cafe = Math.min(Math.max(0, cafeBuff), CAFE_BUFF_CAP);
  const group = groupSize >= GROUP_BONUS_MIN_PEOPLE ? GROUP_BONUS_MULTIPLIER : 1;
  return (1 + focus + item + cafe) * group;
}

export interface StudyGain {
  xp: number;
  coins: number;
  levelUps: number;
  streakStarted: boolean;
}

/**
 * 인정된 공부 시간을 진행도에 반영한다 (순수 함수, 서버가 heartbeat마다 호출).
 * XP·코인·스탯 경험치는 소수로 쌓고 화면에서 내림해서 보여준다.
 */
export function applyStudy(
  p: Progress,
  { creditSec, category, dateKey, bonuses }: { creditSec: number; category: Category; dateKey: string; bonuses: XpBonuses },
): { next: Progress; gain: StudyGain } {
  if (creditSec <= 0) return { next: p, gain: { xp: 0, coins: 0, levelUps: 0, streakStarted: false } };

  const minutes = creditSec / 60;
  const xpGain = minutes * xpMultiplier(bonuses);
  let coinGain = minutes;

  let { streak, lastStudyDate } = p;
  let streakStarted = false;
  if (lastStudyDate !== dateKey) {
    streak = lastStudyDate === prevDateKey(dateKey) ? streak + 1 : 1;
    lastStudyDate = dateKey;
    coinGain += STREAK_COIN_UNIT * Math.min(streak, STREAK_COIN_MAX_DAYS);
    streakStarted = true;
  }

  const xp = p.xp + xpGain;
  const level = Math.max(p.level, levelFromXp(xp).level);
  const levelUps = level - p.level;
  const stat = CATEGORIES[category].stat;

  return {
    next: {
      ...p,
      xp,
      level,
      coins: p.coins + coinGain,
      freePoints: p.freePoints + levelUps * FREE_POINTS_PER_LEVEL,
      statXp: { ...p.statXp, [stat]: (p.statXp[stat] ?? 0) + minutes },
      streak,
      lastStudyDate,
    },
    gain: { xp: xpGain, coins: coinGain, levelUps, streakStarted },
  };
}

/** 연속 작업 3시간마다 스탯 포인트 1 */
export const RUN_REWARD_SEC = 3 * 3600;
/** 사이에 쉰 시간이 이 이하면 연속으로 쳐준다 */
export const RUN_GAP_GRACE_SEC = 30 * 60;

export interface WorkRun {
  /** 지금 이어지고 있는 연속 작업 시간 (보상 받고 남은 몫) */
  sec: number;
  /** 마지막으로 인정된 작업이 끝난 시각 */
  lastAtMs: number;
}

/**
 * 인정된 작업 시간을 연속 기록에 더한다.
 * 이번 작업이 시작된 시각(now - credit)과 지난 작업이 끝난 시각 사이가 30분을 넘으면 처음부터 다시 센다.
 */
export function advanceRun(run: WorkRun | null | undefined, nowMs: number, creditSec: number): { run: WorkRun; points: number } {
  if (creditSec <= 0) return { run: run ?? { sec: 0, lastAtMs: nowMs }, points: 0 };
  const startMs = nowMs - creditSec * 1000;
  const keep = run && startMs - run.lastAtMs <= RUN_GAP_GRACE_SEC * 1000;
  let sec = (keep ? run.sec : 0) + creditSec;
  let points = 0;
  while (sec >= RUN_REWARD_SEC) {
    sec -= RUN_REWARD_SEC;
    points++;
  }
  return { run: { sec, lastAtMs: nowMs }, points };
}
