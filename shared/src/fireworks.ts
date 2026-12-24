/**
 * 광장 폭죽: 코인을 내고 광장 하늘에 폭죽을 쏜다. 광장에 있는 모두가 본다.
 * RTDB rooms/plaza/fireworks/{push} (서버만 씀). 1분 지난 것은 서버가 쏠 때마다 치운다.
 */

export type FireworkKind = 'gold' | 'color' | 'heart';

export interface FireworkDef {
  id: FireworkKind;
  name: string;
  price: number;
}

export const FIREWORKS: readonly FireworkDef[] = [
  { id: 'gold', name: '금빛 폭죽', price: 50 },
  { id: 'color', name: '오색 폭죽', price: 50 },
  { id: 'heart', name: '하트 폭죽', price: 100 },
];

export const FIREWORK_BY_ID: Record<FireworkKind, FireworkDef> = Object.fromEntries(FIREWORKS.map((f) => [f.id, f])) as Record<FireworkKind, FireworkDef>;

/** 한 사람이 다시 쏠 수 있기까지 */
export const FIREWORK_COOLDOWN_MS = 10_000;
/** 이보다 오래된 폭죽 기록은 지운다 */
export const FIREWORK_KEEP_MS = 60_000;

export function isFireworkKind(v: unknown): v is FireworkKind {
  return typeof v === 'string' && FIREWORKS.some((f) => f.id === v);
}

/** rooms/plaza/fireworks/{push} */
export interface FireworkEvent {
  by: string;
  byName: string;
  kind: FireworkKind;
  /** 쏜 시각 (서버 시계 ms) */
  at: number;
}
