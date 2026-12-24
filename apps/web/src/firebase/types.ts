import type { Timestamp } from 'firebase/firestore';
import type { Appearance, CafeBuff, Category, Desk, Equipped, NameTag, SessionStatus, Stat, PauseReason } from '@doit/shared';

export interface UserDoc {
  name: string;
  classId: string | null;
  activeSessionId: string | null;
  level: number;
  xp: number;
  coins: number;
  freePoints: number;
  /** 연속 작업 기록 (서버가 씀) */
  run?: { sec: number; lastAtMs: number };
  stats: Record<Stat, number>;
  statXp: Record<Stat, number>;
  streak: number;
  lastStudyDate: string | null;
  appearance?: Appearance;
  inventory?: string[];
  equipped?: Equipped;
  /** 앉을 때 책상에 놓이는 노트북·음료·소품 (서버 setDesk 로만 씀) */
  desk?: Desk;
  /** 산 책상 꾸미기 소품 (buyDeco) */
  deskOwned?: string[];
  /** 산 이름 색·테두리·칭호 (buyTag) */
  tagOwned?: string[];
  /** 고른 이름표 (setTag) */
  tag?: NameTag;
  /** 카페에서 주문한 메뉴의 XP 보너스 (orderMenu). until 이 지나면 효과 없음 */
  cafeBuff?: CafeBuff;
}

export interface ClassDoc {
  name: string;
  inviteCode: string;
  ownerUid: string;
  memberUids: string[];
}

export interface SessionDoc {
  uid: string;
  classId: string;
  category: Category;
  title: string;
  status: SessionStatus;
  pauseReason?: PauseReason;
  startedAt: Timestamp;
  lastBeat: Timestamp;
  validSec: number;
  xpGained?: number;
  coinsGained?: number;
  levelUps?: number;
}

export interface DailyStatsDoc {
  uid: string;
  classId: string;
  date: string;
  totalSec: number;
  byCategory: Partial<Record<Category, number>>;
}
