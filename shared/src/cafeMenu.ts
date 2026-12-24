/**
 * 카페 메뉴: 바리스타에게 코인으로 주문하면 잠깐 동안 XP 보너스.
 * 서버(orderMenu, heartbeat XP 계산)와 화면(메뉴판, 책상 위 음료, 남은 시간)이 같이 쓴다.
 */
import type { DrinkId } from './desk';

export type MenuId = 'americano' | 'latte' | 'chocoLatte' | 'smoothie' | 'croissant' | 'cheesecake';

export interface MenuItem {
  id: MenuId;
  label: string;
  price: number;
  /** XP 보너스 (0.05 = +5%) */
  buff: number;
  /** 효과 시간 (분) */
  min: number;
  desc: string;
  /** 음료면 책상에 놓이는 컵 모양 (디저트는 없음 → 접시) */
  drink?: DrinkId;
}

export const MENU: MenuItem[] = [
  { id: 'americano', label: '아메리카노', price: 15, buff: 0.03, min: 30, desc: '가볍게 정신 차리기', drink: 'icedAmericano' },
  { id: 'latte', label: '카페라떼', price: 20, buff: 0.05, min: 30, desc: '부드럽게 집중', drink: 'latte' },
  { id: 'chocoLatte', label: '초코라떼', price: 25, buff: 0.05, min: 40, desc: '당 충전', drink: 'chocoLatte' },
  { id: 'smoothie', label: '딸기 스무디', price: 30, buff: 0.05, min: 60, desc: '오래가는 상큼함', drink: 'strawberrySmoothie' },
  { id: 'croissant', label: '크루아상', price: 20, buff: 0.03, min: 60, desc: '든든한 간식' },
  { id: 'cheesecake', label: '치즈케이크', price: 35, buff: 0.08, min: 40, desc: '마감 직전의 보상' },
];

export const MENU_BY_ID: Record<string, MenuItem> = Object.fromEntries(MENU.map((m) => [m.id, m]));
export const isMenuId = (v: unknown): v is MenuId => typeof v === 'string' && MENU.some((m) => m.id === v);

/** 메뉴 보너스 상한 (장비 보너스와 따로) */
export const CAFE_BUFF_CAP = 0.1;
/** 같은 메뉴를 또 시키면 남은 시간에 더해지는데, 지금부터 최대 이만큼까지 */
export const CAFE_BUFF_MAX_MIN = 120;

/** users/{uid}.cafeBuff: 지금 효과 중인 메뉴와 끝나는 시각(ms) */
export interface CafeBuff {
  itemId: MenuId;
  until: number;
}

/** 저장된 값이 효과 중이면 그대로, 아니면 null (모르는 메뉴·지난 것·손상된 값) */
export function activeCafeBuff(v: unknown, nowMs: number): CafeBuff | null {
  if (!v || typeof v !== 'object') return null;
  const { itemId, until } = v as { itemId?: unknown; until?: unknown };
  if (!isMenuId(itemId) || typeof until !== 'number' || !(until > nowMs)) return null;
  return { itemId, until };
}

/** 지금 받는 메뉴 XP 보너스 (상한은 xpMultiplier 에서 자른다) */
export function cafeBuffAt(v: unknown, nowMs: number): number {
  const b = activeCafeBuff(v, nowMs);
  return b ? MENU_BY_ID[b.itemId]!.buff : 0;
}

/**
 * 주문 후 효과. 같은 메뉴를 효과 중에 또 시키면 남은 시간에 더하고(최대 지금부터 CAFE_BUFF_MAX_MIN 분),
 * 다른 메뉴면 새 메뉴로 바꾼다 (보너스는 하나만).
 */
export function orderBuff(prev: unknown, itemId: MenuId, nowMs: number): CafeBuff {
  const item = MENU_BY_ID[itemId]!;
  const cur = activeCafeBuff(prev, nowMs);
  const add = item.min * 60_000;
  if (cur && cur.itemId === itemId) return { itemId, until: Math.min(cur.until + add, nowMs + CAFE_BUFF_MAX_MIN * 60_000) };
  return { itemId, until: nowMs + add };
}
