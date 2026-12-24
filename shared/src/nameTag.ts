/**
 * 이름표 꾸미기: 이름 색, 이름표 테두리, 칭호. 한 번 사면 계속 쓰고, 고른 것만 머리 위 이름에 보인다.
 * 서버(buyTag, setTag)와 화면(캐릭터 창, 이름표 그리기)이 같이 쓴다. id 는 세 종류를 통틀어 겹치지 않는다.
 */

export type TagKind = 'color' | 'frame' | 'title';

export interface TagItem {
  id: string;
  kind: TagKind;
  label: string;
  price: number;
}

export interface NameColor extends TagItem {
  kind: 'color';
  /** 이름 글자 색 (CSS) */
  color: string;
}

export interface TagFrame extends TagItem {
  kind: 'frame';
  /** 이름표 바탕 · 테두리 (CSS, 바탕은 살짝 비친다) */
  bg: string;
  line: string;
}

export const NAME_COLOR_PRICE = 100;
export const TAG_FRAME_PRICE = 200;

const C = (id: string, label: string, color: string): NameColor => ({ id, kind: 'color', label, price: NAME_COLOR_PRICE, color });
const F = (id: string, label: string, bg: string, line: string): TagFrame => ({ id, kind: 'frame', label, price: TAG_FRAME_PRICE, bg, line });

/** 어두운 외곽선 위에서 잘 읽히는 밝은 색만 */
export const NAME_COLORS: NameColor[] = [
  C('c_mint', '민트', '#8ff0c8'),
  C('c_sky', '하늘', '#9fd4ff'),
  C('c_lavender', '라벤더', '#c9b3ff'),
  C('c_pink', '벚꽃', '#ffb0cf'),
  C('c_tangerine', '귤', '#ffb46b'),
  C('c_lemon', '레몬', '#fff08a'),
  C('c_lime', '연두', '#c6f27a'),
  C('c_gold', '금빛', '#ffd75e'),
];

export const TAG_FRAMES: TagFrame[] = [
  F('f_wood', '원목', '#4a2f1e', '#c89a62'),
  F('f_night', '밤하늘', '#1b2142', '#7f95ff'),
  F('f_berry', '베리', '#43182f', '#ff86b6'),
  F('f_gold', '금테', '#2a2116', '#f0c83a'),
];

export const TITLES: TagItem[] = [
  { id: 't_regular', kind: 'title', label: '카페 단골', price: 150 },
  { id: 't_caffeine', kind: 'title', label: '커피 수혈 중', price: 150 },
  { id: 't_deadline', kind: 'title', label: '마감 전사', price: 200 },
  { id: 't_allnight', kind: 'title', label: '밤샘 장인', price: 250 },
  { id: 't_catlover', kind: 'title', label: '고양이 집사', price: 250 },
  { id: 't_codefairy', kind: 'title', label: '코딩 요정', price: 300 },
  { id: 't_focusgod', kind: 'title', label: '집중의 신', price: 500 },
];

export const TAG_ITEMS: TagItem[] = [...NAME_COLORS, ...TAG_FRAMES, ...TITLES];
export const TAG_BY_ID: Record<string, TagItem> = Object.fromEntries(TAG_ITEMS.map((t) => [t.id, t]));
const COLOR_BY_ID: Record<string, NameColor> = Object.fromEntries(NAME_COLORS.map((t) => [t.id, t]));
const FRAME_BY_ID: Record<string, TagFrame> = Object.fromEntries(TAG_FRAMES.map((t) => [t.id, t]));

export const tagItem = (id: unknown): TagItem | null => (typeof id === 'string' && TAG_ITEMS.find((t) => t.id === id)) || null;

/** users/{uid}.tag 와 presence.tag: 고른 이름 색·테두리·칭호 id (없으면 기본) */
export interface NameTag {
  color?: string;
  frame?: string;
  title?: string;
}

/** 모르는 id·종류가 다른 id 는 버린다 (옛 클라이언트, 손상된 값). owned 를 주면 가진 것만 남긴다 */
export function normalizeTag(v: unknown, owned?: readonly string[]): NameTag {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: NameTag = {};
  for (const kind of ['color', 'frame', 'title'] as const) {
    const t = tagItem(o[kind]);
    if (t && t.kind === kind && (!owned || owned.includes(t.id))) out[kind] = t.id;
  }
  return out;
}

/** 이름표 그리기용: 고른 것의 실제 값 */
export function tagStyle(tag: NameTag | null | undefined): { color: string | null; frame: TagFrame | null; title: string | null } {
  return {
    color: (tag?.color && COLOR_BY_ID[tag.color]?.color) || null,
    frame: (tag?.frame && FRAME_BY_ID[tag.frame]) || null,
    title: (tag?.title && TAG_BY_ID[tag.title]?.kind === 'title' && TAG_BY_ID[tag.title]!.label) || null,
  };
}
