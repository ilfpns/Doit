/**
 * 고양이 용품: 츄르(코인), 방석, 옷. 반 카페마다 고양이마다 따로.
 * Firestore catGoods/{방}_{고양이 id} (서버만 씀). 사고 줄 때마다 그 고양이 "팬 점수"가 쌓이고,
 * 고양이는 방에 있는 1등 팬 곁으로 자주 간다.
 */

/** 카페 고양이 id (웹 CatSprite 의 CATS 와 같다) */
export const CAT_IDS = ['cat-calico', 'cat-ragdoll', 'cat-tabby'] as const;
export type CatId = (typeof CAT_IDS)[number];

export function isCatId(v: unknown): v is CatId {
  return typeof v === 'string' && (CAT_IDS as readonly string[]).includes(v);
}

/** 츄르 한 번 (코인) */
export const CHURU_COST = 10;
/** 츄르 먹는 시간, 다시 줄 수 있기까지 (잠금의 busy / until, 돈을 받은 시각부터) */
export const CHURU_REACT_MS = 3200;
export const CHURU_COOLDOWN_MS = 10_000;
/** 츄르 잠금을 잡고 돈을 받기까지 기다리는 시간 (이 동안은 "하는 중") */
export const CHURU_PAY_MS = 15_000;

export const CUSHION_COST = 200;
export const OUTFIT_COST = 150;

export type OutfitId = 'scarf' | 'ribbon' | 'bandana' | 'santa';
export const OUTFITS: readonly { id: OutfitId; name: string }[] = [
  { id: 'scarf', name: '빨간 목도리' },
  { id: 'ribbon', name: '분홍 리본' },
  { id: 'bandana', name: '파란 반다나' },
  { id: 'santa', name: '산타 모자' },
];

export function isOutfitId(v: unknown): v is OutfitId {
  return typeof v === 'string' && OUTFITS.some((o) => o.id === v);
}

export type CatGoodsItem = 'cushion' | OutfitId;

/** 살 것의 값 (없는 것이면 null) */
export function catGoodsPrice(item: unknown): number | null {
  if (item === 'cushion') return CUSHION_COST;
  if (isOutfitId(item)) return OUTFIT_COST;
  return null;
}

/** 팬 점수: 10코인당 1점 */
export const FAN_POINTS = { churu: 1, cushion: 20, outfit: 15 } as const;

/** catGoods/{방}_{고양이 id} */
export interface CatGoodsDoc {
  cushion?: boolean;
  outfit?: OutfitId | null;
  /** uid → 팬 점수 */
  fans?: Record<string, number>;
  /** uid → 이름 (보여 주기용) */
  fanNames?: Record<string, string>;
}

export const catGoodsDocId = (room: string, catId: string) => `${room}_${catId}`;

/** 팬 순위 (점수 높은 순, 같으면 uid 순으로 모두의 화면에서 같게) */
export function topFans(doc: CatGoodsDoc | null | undefined, n = 3): { uid: string; name: string; points: number }[] {
  return Object.entries(doc?.fans ?? {})
    .filter(([, p]) => p > 0)
    .map(([uid, points]) => ({ uid, name: doc?.fanNames?.[uid] ?? '친구', points }))
    .sort((a, b) => b.points - a.points || (a.uid < b.uid ? -1 : 1))
    .slice(0, n);
}
