/**
 * 반 공동 기금: 반 사람들이 코인을 모아 우리 반 카페를 꾸민다.
 * Firestore classFunds/{반 id} (서버만 씀, 로그인한 사람 누구나 읽음: 광장 간판이 다른 반 것도 보여야 해서).
 *
 * 해금 방식: 누적 문턱. 기금(지금까지 모인 총액)이 장식 값에 닿으면 저절로 열린다.
 * 기금은 줄지 않으니 한 번 열린 장식은 계속 남는다 (누가 고르거나 쓸 필요 없음, 반 전체가 같이 보는 목표)
 */

/** 한 번에 넣을 수 있는 코인 */
export const FUND_MIN = 10;
export const FUND_MAX = 1000;

export type UpgradeId = 'plants' | 'rug' | 'catTower' | 'stringLights' | 'goldPlaque' | 'garland' | 'trophyShelf' | 'neonSign';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  desc: string;
  /** 기금이 이만큼 모이면 열린다 (누적) */
  cost: number;
}

/** 값이 낮은 순 */
export const CLASS_UPGRADES: readonly UpgradeDef[] = [
  { id: 'plants', name: '큰 화분 세트', desc: '구석구석 키 큰 화분', cost: 180 },
  { id: 'rug', name: '바닥 러그 교체', desc: '큰 테이블 아래 무늬 러그', cost: 300 },
  { id: 'catTower', name: '고양이 캣타워', desc: '치즈가 좋아하는 3단 캣타워', cost: 480 },
  { id: 'stringLights', name: '창가 꼬마전구', desc: '창문 위로 늘어진 전구 줄', cost: 720 },
  { id: 'goldPlaque', name: '금색 반 현판', desc: '카페 벽과 광장 간판이 금빛으로', cost: 1200 },
  { id: 'garland', name: '반 가랜드', desc: '벽을 가로지르는 삼각 깃발 줄', cost: 1600 },
  { id: 'trophyShelf', name: '우승 트로피 선반', desc: '우리 반 금 트로피 진열 선반', cost: 2200 },
  { id: 'neonSign', name: '반 네온 사인', desc: '벽에 걸린 "열공중" 네온 불빛', cost: 3000 },
];

export const UPGRADE_BY_ID: Record<UpgradeId, UpgradeDef> = Object.fromEntries(CLASS_UPGRADES.map((u) => [u.id, u])) as Record<UpgradeId, UpgradeDef>;

/** 기금 액수로 열린 장식들 (값 순) */
export function unlockedUpgrades(fund: number): UpgradeId[] {
  return CLASS_UPGRADES.filter((u) => fund >= u.cost).map((u) => u.id);
}

/** 다음 목표 (다 열렸으면 null). prev 는 직전 목표 값 (진행 막대의 시작점) */
export function nextUpgrade(fund: number): { upgrade: UpgradeDef; prev: number; left: number } | null {
  let prev = 0;
  for (const u of CLASS_UPGRADES) {
    if (fund < u.cost) return { upgrade: u, prev, left: u.cost - fund };
    prev = u.cost;
  }
  return null;
}

/** 이번 기부로 새로 열린 장식 */
export function newlyUnlocked(before: number, after: number): UpgradeId[] {
  return CLASS_UPGRADES.filter((u) => before < u.cost && after >= u.cost).map((u) => u.id);
}

/** classFunds/{반 id} */
export interface ClassFundDoc {
  /** 지금까지 모인 총액 */
  fund: number;
  /** 사람별 누적 기부 (작은 순위표) */
  donors?: Record<string, { name: string; total: number }>;
}

/** 많이 낸 순 (같으면 이름순) */
export function topDonors(doc: ClassFundDoc | null | undefined, n = 5): { uid: string; name: string; total: number }[] {
  return Object.entries(doc?.donors ?? {})
    .map(([uid, d]) => ({ uid, name: d.name, total: d.total }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, n);
}

/** 기부 금액 확인: 정수, FUND_MIN~FUND_MAX */
export function isFundAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= FUND_MIN && v <= FUND_MAX;
}
