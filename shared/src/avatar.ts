/**
 * 복셀 캐릭터 외형. 팔레트 인덱스만 저장하고 색은 클라이언트가 해석한다.
 *
 * 호환 규칙: 이미 저장된 외형이 그대로 보이도록 팔레트는 "뒤에 붙이기만" 하고 순서를 바꾸지 않는다.
 * 새 항목(옷 종류, 눈, 볼터치)은 문서에 없을 수 있으니 기본값이 예전 모습과 같다.
 */
export const PALETTES = {
  skin: [
    0xf6d2b0, 0xeab98f, 0xd39a6a, 0xa8714a, 0x7a4e32,
    // 추가
    0xfde4d2, 0xf0c09a,
  ],
  hair: [
    0x2b2321, 0x5a3524, 0x8a4b2a, 0xd9672b, 0xf0c94a, 0xe8e2d4, 0x4a6fd1, 0xd45a9a,
    // 추가: 애쉬브라운, 밀크티, 와인, 라벤더, 민트, 베이비핑크, 그레이, 블루블랙
    0x6e5a4e, 0xb8916c, 0x8e2f3c, 0xbfb0e3, 0x9fd3c0, 0xf2b6c6, 0x8c8c94, 0x2f3d5c,
  ],
  top: [
    0xf4f4f0, 0x4fa3e0, 0xf0c83a, 0x2f2f38, 0xe05a4a, 0x46b07a, 0xd977b0, 0x8a6ff0,
    // 추가: 크림, 베이지, 카멜, 세이지, 올리브, 네이비, 하늘, 더스티로즈, 라벤더, 머스터드, 버건디, 차콜, 민트, 브라운
    0xf2e6cf, 0xd9b98f, 0xb07a4a, 0x9db38a, 0x6b7a45, 0x2c3a5e, 0xa8cdea, 0xe6a9a9, 0xbfb0e0, 0xd9a32e, 0x7d2e3a, 0x4a4a52,
    0xb5e0cf, 0x6b4a36,
  ],
  bottom: [
    0x2a2f5a, 0x2b2b30, 0xd8a640, 0x8a5a34, 0x3f6fa8, 0x7a3c8a, 0xc8473c, 0xe8e2d4,
    // 추가: 연청, 카키, 베이지, 그레이, 올리브, 교복 초록, 와인, 핑크, 차콜
    0x86a8cc, 0xb5a27a, 0xd9c4a0, 0x8a8a90, 0x5c6640, 0x2e4a3c, 0x6e2a33, 0xe8a6b8, 0x45454d,
  ],
  shoes: [
    0x3a2620, 0x1e1e24, 0xf4f4f0, 0xc8473c,
    // 추가: 브라운, 네이비, 핑크, 베이지, 세이지
    0x8a5a34, 0x2a2f5a, 0xe8a6b8, 0xd9c4a0, 0x9db38a,
  ],
} as const;

/** 앞의 4개는 처음부터 있던 스타일. 새 스타일은 뒤에 붙인다 */
export const HAIR_STYLES = [
  'short', 'long', 'spiky', 'bob',
  'sidepart', 'mash', 'twoblock', 'wolf', 'buzz', 'curly',
  'ponytail', 'twintail', 'bun', 'hime', 'wavy', 'braids',
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

/** 상의 종류. tee 가 예전부터 입던 기본 티셔츠 */
export const TOP_STYLES = ['tee', 'stripe', 'shirt', 'hoodie', 'sweater', 'cardigan', 'vest', 'blazer', 'jacket', 'dress'] as const;
export type TopStyle = (typeof TOP_STYLES)[number];

/** 하의 종류. pants 가 예전부터 입던 기본 바지 */
export const BOTTOM_STYLES = ['pants', 'wide', 'shorts', 'skirt', 'longskirt'] as const;
export type BottomStyle = (typeof BOTTOM_STYLES)[number];

/** 눈 모양. dot 이 예전부터 있던 눈 */
export const EYE_STYLES = ['dot', 'sparkle', 'lash', 'smile', 'calm'] as const;
export type EyeStyle = (typeof EYE_STYLES)[number];

export interface Appearance {
  skin: number;
  hair: number;
  hairStyle: HairStyle;
  top: number;
  bottom: number;
  shoes: number;
  /** 아래는 나중에 생긴 항목. 저장된 문서에는 없을 수 있다 (없으면 기본값) */
  topStyle: TopStyle;
  bottomStyle: BottomStyle;
  eyes: EyeStyle;
  blush: boolean;
}

export type PaletteKey = keyof typeof PALETTES;

/** 나중에 생긴 항목의 기본값 (= 예전 모습) */
export const APPEARANCE_EXTRA_DEFAULTS = { topStyle: 'tee', bottomStyle: 'pants', eyes: 'dot', blush: false } as const satisfies Pick<
  Appearance,
  'topStyle' | 'bottomStyle' | 'eyes' | 'blush'
>;
export type AppearanceExtraKey = keyof typeof APPEARANCE_EXTRA_DEFAULTS;
export const APPEARANCE_EXTRA_KEYS = Object.keys(APPEARANCE_EXTRA_DEFAULTS) as AppearanceExtraKey[];

export const DEFAULT_APPEARANCE: Appearance = {
  skin: 0,
  hair: 1,
  hairStyle: 'short',
  top: 1,
  bottom: 0,
  shoes: 0,
  ...APPEARANCE_EXTRA_DEFAULTS,
};

export function randomAppearance(rand: () => number = Math.random): Appearance {
  const pick = (n: number) => Math.floor(rand() * n);
  return {
    skin: pick(PALETTES.skin.length),
    hair: pick(PALETTES.hair.length),
    hairStyle: HAIR_STYLES[pick(HAIR_STYLES.length)]!,
    top: pick(PALETTES.top.length),
    bottom: pick(PALETTES.bottom.length),
    shoes: pick(PALETTES.shoes.length),
    topStyle: TOP_STYLES[pick(TOP_STYLES.length)]!,
    bottomStyle: BOTTOM_STYLES[pick(BOTTOM_STYLES.length)]!,
    eyes: EYE_STYLES[pick(EYE_STYLES.length)]!,
    blush: rand() < 0.4,
  };
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** 잘못된 값이 들어와도 그릴 수 있게 보정한다. */
export function normalizeAppearance(a: Partial<Appearance> | null | undefined): Appearance {
  const idx = (k: PaletteKey) => {
    const v = a?.[k];
    return typeof v === 'number' && v >= 0 && v < PALETTES[k].length ? Math.floor(v) : DEFAULT_APPEARANCE[k];
  };
  return {
    skin: idx('skin'),
    hair: idx('hair'),
    hairStyle: oneOf(HAIR_STYLES, a?.hairStyle, DEFAULT_APPEARANCE.hairStyle),
    top: idx('top'),
    bottom: idx('bottom'),
    shoes: idx('shoes'),
    topStyle: oneOf(TOP_STYLES, a?.topStyle, DEFAULT_APPEARANCE.topStyle),
    bottomStyle: oneOf(BOTTOM_STYLES, a?.bottomStyle, DEFAULT_APPEARANCE.bottomStyle),
    eyes: oneOf(EYE_STYLES, a?.eyes, DEFAULT_APPEARANCE.eyes),
    blush: a?.blush === true,
  };
}

/** 처음 만들 때는 무료, 그 뒤로 외형을 바꿀 때마다 드는 코인 (이름 바꾸기는 무료) */
export const APPEARANCE_CHANGE_COST = 20;

/** 두 외형이 같은지 (빠진 항목은 기본값으로 채워서 비교) */
export function sameAppearance(a: Partial<Appearance> | null | undefined, b: Partial<Appearance> | null | undefined): boolean {
  const x = normalizeAppearance(a);
  const y = normalizeAppearance(b);
  return (Object.keys(x) as (keyof Appearance)[]).every((k) => x[k] === y[k]);
}
