import type { Poly } from '../voxel';
import type { OutfitId } from '@doit/shared';
import { partsToPolys, type Part } from './model';

/** 카페 고양이 세 마리: 삼색이(1층), 랙돌·고등어 턱시도(2층) */
export type CatKind = 'calico' | 'ragdoll' | 'tabby';
export type CatPose = 'walk' | 'sit' | 'loaf';

interface Coat {
  body: number;
  belly: number;
  head: number;
  face: number;
  earL: number;
  earR: number;
  tail: number;
  legs: number;
  eye: number;
  nose: number;
  /** 등·머리 위에 얹는 무늬 (몸통 기준 로컬 좌표: f, s, fl, sl, 어디 위인지) */
  marks: { on: 'back' | 'head'; f: number; s: number; fl: number; sl: number; color: number }[];
}

const PINK = 0xe7a3a3;

const COATS: Record<CatKind, Coat> = {
  // 흰 바탕에 주황·검정 얼룩, 호박색 눈
  calico: {
    body: 0xf6f2ea,
    belly: 0xfbf8f2,
    head: 0xf6f2ea,
    face: 0xfbf8f2,
    earL: 0x2b2622,
    earR: 0xe0913f,
    tail: 0xe0913f,
    legs: 0xfbf8f2,
    eye: 0x8a6a1e,
    nose: PINK,
    marks: [
      { on: 'head', f: -1, s: -4, fl: 6, sl: 4, color: 0x2b2622 },
      { on: 'head', f: -1, s: 0.5, fl: 5, sl: 3.5, color: 0xe0913f },
      { on: 'back', f: -7, s: -4, fl: 6, sl: 5, color: 0xe0913f },
      { on: 'back', f: -1, s: 0, fl: 5, sl: 4, color: 0x2b2622 },
    ],
  },
  // 흰 털, 귀·얼굴 둘레·꼬리는 회갈색, 파란 눈
  ragdoll: {
    body: 0xf2eee8,
    belly: 0xfbf9f5,
    head: 0xb7aca2,
    face: 0xfbf9f5,
    earL: 0x8c8078,
    earR: 0x8c8078,
    tail: 0xa89c92,
    legs: 0xfbf9f5,
    eye: 0x6f9de0,
    nose: PINK,
    marks: [{ on: 'back', f: -6, s: -3, fl: 9, sl: 6, color: 0xe2dbd2 }],
  },
  // 회색 고등어 줄무늬 등, 흰 얼굴·가슴·발, 초록 눈
  tabby: {
    body: 0x7f7b76,
    belly: 0xf6f3ee,
    head: 0x7f7b76,
    face: 0xf6f3ee,
    earL: 0x6a6662,
    earR: 0x6a6662,
    tail: 0x6f6b66,
    legs: 0xf6f3ee,
    eye: 0x8fae5a,
    nose: 0xc98f86,
    marks: [
      { on: 'back', f: -7, s: -4, fl: 1.4, sl: 8, color: 0x4d4a46 },
      { on: 'back', f: -3.5, s: -4, fl: 1.4, sl: 8, color: 0x4d4a46 },
      { on: 'back', f: 0, s: -4, fl: 1.4, sl: 8, color: 0x4d4a46 },
      { on: 'back', f: 3, s: -4, fl: 1.4, sl: 8, color: 0x4d4a46 },
      { on: 'head', f: 0, s: -1, fl: 4, sl: 2, color: 0x4d4a46 },
    ],
  },
};

/**
 * 고양이 복셀. 로컬 (f: 앞, s: 옆, z: 위). 사람(56)보다 훨씬 작게 (키 ~19).
 * walk 는 frame 으로 다리를 번갈아 내민다. sit 은 홀수 frame 에서 고개를 숙인다 (핥기).
 * outfit: 반 사람들이 사 준 옷 (목도리·리본·반다나·산타 모자)
 */
export function catPolys(kind: CatKind, angle: number, pose: CatPose, frame = 0, outfit: OutfitId | null = null): Poly[] {
  const c = COATS[kind];
  const parts: Part[] = [];
  const add = (f: number, s: number, z: number, fl: number, sl: number, h: number, color: number) => parts.push({ f, s, z, fl, sl, h, color });

  // 머리 (얼굴 앞면에 눈·코), 귀, 무늬
  const head = (hf: number, hz: number) => {
    add(hf, -4, hz, 7, 8, 7, c.head);
    add(hf + 4.5, -3.5, hz, 2.6, 7, 4.5, c.face); // 주둥이·볼 (흰 부분)
    add(hf + 6.8, -2.8, hz + 4.2, 0.4, 1.4, 1.6, c.eye);
    add(hf + 6.8, 1.4, hz + 4.2, 0.4, 1.4, 1.6, c.eye);
    add(hf + 7, -0.6, hz + 2.6, 0.4, 1.2, 1, c.nose);
    add(hf + 1.5, -4, hz + 7, 2.5, 2.4, 3, c.earL);
    add(hf + 1.5, 1.6, hz + 7, 2.5, 2.4, 3, c.earR);
    for (const m of c.marks) if (m.on === 'head') add(hf + 1 + m.f * 0.6, m.s, hz + 7, m.fl * 0.8, m.sl, 0.5, m.color);
  };
  /** 옷: hf·hz 는 머리 상자의 뒤·아래, top 은 머리 윗면, neck 은 목 높이 */
  const wear = (hf: number, top: number, neck: number) => {
    if (outfit === 'scarf') {
      add(hf - 1.2, -4.4, neck, 3.2, 8.8, 2.4, 0xc8433a);
      add(hf - 1, -4.4, neck + 0.9, 3, 8.8, 0.6, 0xf1e6d2);
      add(hf - 0.8, 3.6, neck - 4, 2, 1.4, 4, 0xc8433a);
    } else if (outfit === 'bandana') {
      add(hf - 1, -4.3, neck, 2.8, 8.6, 1.8, 0x3f6fb0);
      add(hf + 1, -2.6, neck - 2.6, 1.4, 5.2, 2.6, 0x3f6fb0);
      add(hf + 1.1, -1.2, neck - 4, 1.4, 2.4, 1.4, 0x3f6fb0);
      add(hf + 1.6, -1.6, neck - 1.2, 0.4, 0.8, 0.8, 0xf6f2ea);
    } else if (outfit === 'ribbon') {
      add(hf + 2, -2.8, top, 2, 2, 2.4, 0xff8fb0);
      add(hf + 2, 0.8, top, 2, 2, 2.4, 0xff8fb0);
      add(hf + 2.1, -0.8, top + 0.3, 2, 1.6, 1.8, 0xd9547a);
    } else if (outfit === 'santa') {
      add(hf + 0.4, -4.3, top, 6.4, 8.6, 1.6, 0xf6f2ea);
      add(hf + 1.1, -3.4, top + 1.6, 4.8, 6.8, 2.4, 0xc8433a);
      add(hf + 1.6, -2.4, top + 4, 3.6, 4.8, 2, 0xc8433a);
      add(hf + 1.2, -1, top + 6, 2.4, 2.2, 1.6, 0xc8433a);
      add(hf + 0.4, -0.9, top + 7.6, 1.9, 1.9, 1.9, 0xf6f2ea);
    }
  };
  const back = (bf: number, bz: number, scale = 1) => {
    for (const m of c.marks) if (m.on === 'back') add(bf + m.f * scale, m.s, bz, m.fl * scale, m.sl, 0.5, m.color);
  };

  if (pose === 'walk') {
    const step = [0, 1.5, 0, -1.5][frame % 4]!;
    add(-8, -4, 5, 14, 8, 7, c.body);
    add(-6, -3.5, 4.6, 11, 7, 1, c.belly);
    back(0, 12);
    for (const [lf, ls, ph] of [
      [3, -3.5, 1],
      [3, 1, -1],
      [-7, -3.5, -1],
      [-7, 1, 1],
    ] as const)
      add(lf + step * ph, ls, 0, 2.5, 2.5, 5, c.legs);
    head(5, 9);
    wear(5, 16, 7.6);
    // 꼬리: 뒤로 뻗었다가 위로
    add(-12, -1, 10, 4, 2, 2, c.tail);
    add(-13, -1, 12, 2, 2, 6, c.tail);
  } else if (pose === 'sit') {
    add(-6, -4.5, 0, 8, 9, 8, c.body); // 엉덩이
    add(-2, -3.5, 6, 6, 7, 7, c.body); // 가슴 (곧추)
    add(2, -3, 6, 2, 6, 6, c.belly);
    back(-4, 8, 0.6);
    add(2, -3, 0, 2.5, 2.2, 7, c.legs); // 앞발
    add(2, 0.8, 0, 2.5, 2.2, 7, c.legs);
    // frame 이 홀수면 고개를 살짝 숙인다 (츄르 핥기)
    const dip = frame % 2 ? 1.4 : 0;
    head(-1 + dip * 0.5, 12 - dip);
    wear(-1 + dip * 0.5, 19 - dip, 10.6 - dip);
    // 꼬리: 옆으로 감아 앞발 쪽으로
    add(-6, 4.5, 0, 8, 2, 2, c.tail);
    add(1, 3, 0, 2.5, 2, 2, c.tail);
  } else {
    // 식빵 자세로 졸기: 낮고 둥글게, 눈 감음
    add(-7, -4.5, 0, 13, 9, 7, c.body);
    back(0, 7, 0.9);
    add(4, -4, 0, 7, 8, 6.5, c.head);
    add(8.5, -3.5, 0, 2.6, 7, 4, c.face);
    add(10.8, -2.8, 3.6, 0.4, 1.4, 0.5, 0x3a2e28); // 감은 눈
    add(10.8, 1.4, 3.6, 0.4, 1.4, 0.5, 0x3a2e28);
    add(11, -0.6, 2.2, 0.4, 1.2, 1, c.nose);
    add(5.5, -4, 6.5, 2.5, 2.4, 2.6, c.earL);
    add(5.5, 1.6, 6.5, 2.5, 2.4, 2.6, c.earR);
    add(-8, 4.5, 0, 11, 2, 2, c.tail);
    wear(4, 6.5, 0.8);
  }
  return partsToPolys(parts, angle);
}
