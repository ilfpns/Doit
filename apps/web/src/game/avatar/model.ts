import { PALETTES, actFits, type ActId, type Appearance, type BottomStyle, type EyeStyle, type HairStyle, type ItemDef, type TopStyle } from '@doit/shared';
import { shade, type Poly } from '../voxel';

/** 타일 축 기준 바라보는 방향. +col=화면 오른쪽 아래, +row=왼쪽 아래(정면), -col=왼쪽 위, -row=오른쪽 위 */
export type Facing = 'pc' | 'pr' | 'nc' | 'nr';
/** work = 앉아서 타이핑, sleep = 책상에 엎드려 잠, lie = 소파에 누워 잠, lean = 빈백에 기대 잠 */
export type Pose = 'stand' | 'walk' | 'sit' | 'work' | 'sleep' | 'lie' | 'lean';

/** 동작(춤 등)을 얹을 수 있는 자세 */
export const postureOf = (pose: Pose): 'stand' | 'sit' | 'other' => (pose === 'stand' ? 'stand' : pose === 'sit' ? 'sit' : 'other');

/** 이 자세에서 실제로 보여줄 동작 (못 하는 자세면 null) */
export const shownAct = (pose: Pose, act: ActId | null | undefined): ActId | null => (act && actFits(act, postureOf(pose)) ? act : null);

/** 동작별 한 프레임 길이(ms)와 프레임 수 */
export const ACT_FRAMES: Record<ActId, { ms: number; n: number }> = {
  dance: { ms: 190, n: 8 },
  guitar: { ms: 170, n: 4 },
  wave: { ms: 150, n: 4 },
  cheer: { ms: 120, n: 6 },
};

export interface Part {
  /** 로컬 좌표: f=앞쪽, s=옆(오른손 +), z=위 */
  f: number;
  s: number;
  z: number;
  fl: number;
  sl: number;
  h: number;
  color: number;
  /** 그리기 순서 보정 (눈 하이라이트처럼 얇은 장식이 아래 상자에 묻히지 않게). 클수록 나중에 */
  d?: number;
  /** 윗면을 그리지 않는다 (몸통 위에 덧입힌 띠: 윗면이 몸통을 가로질러 보이지 않게) */
  nt?: boolean;
}

/** 방향 이름 → 각도 (타일 축 기준, 라디안). +col = 0 */
export const FACING_ANGLE: Record<Facing, number> = { pc: 0, pr: Math.PI / 2, nc: Math.PI, nr: -Math.PI / 2 };

/** 이동 방향을 16방향으로 끊는다 (너무 자주 다시 그리지 않게) */
export function quantizeAngle(a: number, steps = 16) {
  const k = (Math.PI * 2) / steps;
  return Math.round(a / k) * k;
}

/** 복셀 사람 폴리곤 (원점 = 발밑 중앙). frame 은 걷기 애니메이션 단계 (0~3). */
/** facing 은 4방향 이름 또는 각도(라디안) */
/**
 * out 을 넘기면 엎드려 잘 때 책상 위로 올라가는 상체(몸통·팔·머리)를 out.upper 로 따로 돌려준다.
 * 책상이 캐릭터보다 앞에 있으면 책상이 머리를 덮으니, 상체만 책상보다 앞에 그리기 위해서다.
 */
/** act 는 춤·기타 같은 동작. 서 있거나(전부) 앉아 있을 때(기타·손 흔들기)만 얹는다 */
export function avatarPolys(
  a: Appearance,
  facing: Facing | number,
  pose: Pose,
  frame = 0,
  items: ItemDef[] = [],
  out?: { upper?: Poly[] },
  actIn: ActId | null = null,
): Poly[] {
  const skin = PALETTES.skin[a.skin]!;
  const hair = PALETTES.hair[a.hair]!;
  const top = PALETTES.top[a.top]!;
  const bottom = PALETTES.bottom[a.bottom]!;
  const shoes = PALETTES.shoes[a.shoes]!;
  const eye = 0x1e1a24;

  // 옷 종류 (예전 문서엔 없을 수 있어서 기본값으로)
  const ts: TopStyle = a.topStyle ?? 'tee';
  const bs: BottomStyle = a.bottomStyle ?? 'pants';
  const dress = ts === 'dress';
  const longSleeve = LONG_SLEEVE.includes(ts);
  /** 팔 색: 니트조끼는 안에 입은 흰 셔츠 소매 */
  const sleeve = ts === 'vest' ? SHIRT : top;
  /** 치마 모양 (원피스는 상의 색 치마) */
  const skirt: 'skirt' | 'longskirt' | null = dress ? 'skirt' : bs === 'skirt' || bs === 'longskirt' ? bs : null;
  const skirtColor = dress ? top : bottom;
  const shorts = !dress && bs === 'shorts';
  const wide = !dress && bs === 'wide';
  /** 다리 색: 치마는 맨다리, 원피스는 하의 색 니삭스, 반바지는 무릎 아래 맨다리 */
  const thighC = skirt ? skin : bottom;
  const shinC = dress ? bottom : skirt || shorts ? skin : bottom;
  const split = thighC !== shinC || !!skirt;

  // 걷기 동작은 작게: 다리만 살짝, 몸은 흔들지 않는다
  const swing = pose === 'walk' ? [0, 1.4, 0, -1.4][frame % 4]! : 0;
  const bob = 0;
  const sit = pose === 'sit' || pose === 'work' || pose === 'sleep';
  const typing = pose === 'work';
  const base = sit ? 15 : 0; // 앉으면 엉덩이 높이 (= 의자 앉는 판 윗면)
  const act = shownAct(pose, actIn);
  const dance = act === 'dance' ? DANCE[frame % DANCE.length]! : null;
  const parts: Part[] = [];
  const add: Add = (f, s, z, fl, sl, h, color, d, nt) => {
    const p: Part = { f, s, z, fl, sl, h, color };
    if (d) p.d = d;
    if (nt) p.nt = true;
    parts.push(p);
  };
  /** 앞뒤(f) 구간 [f0, f1] 만큼만 (치마 안에 묻힌 다리는 안 그린다: 화가 순서가 꼬여 치마 위로 비치지 않게) */
  const spanF = (f0: number, f1: number, s: number, z: number, sl: number, h: number, color: number) => {
    if (f1 - f0 > 0.05) add(f0, s, z, f1 - f0, sl, h, color);
  };
  const spanZ = (f: number, s: number, z0: number, z1: number, fl: number, sl: number, color: number) => {
    if (z1 - z0 > 0.05) add(f, s, z0, fl, sl, z1 - z0, color);
  };

  if (pose === 'lie') {
    // 소파에 반듯이 누워 자는 자세 (얼굴이 위). 앞(f) 방향이 머리 쪽. 쿠션에 살짝 파묻히게
    const z = 11;
    add(-22, -5, z, 5, 4, 5, shoes);
    add(-22, 1, z, 5, 4, 5, shoes);
    const skirtLen = skirt === 'longskirt' ? 15 : 8.5;
    const legEnd = skirt ? -1.5 - skirtLen : -2;
    for (const s0 of [-5, 1]) {
      if (!split) add(-17, s0, z, 15, 4, 4.5, bottom);
      else {
        spanF(-17, Math.min(-9, legEnd), s0, z, 4, 4.5, shinC);
        spanF(-9, legEnd, s0, z, 4, 4.5, thighC);
      }
    }
    if (skirt) add(-1.5 - skirtLen, -6.3, z, skirtLen, 12.6, 5.2, skirtColor);
    add(-2, -6, z, 15, 12, 6, top);
    add(1, -8.5, z + 0.3, 11, 2.5, 4.5, sleeve);
    add(1, 6, z + 0.3, 11, 2.5, 4.5, sleeve);
    add(4, -4, z + 6, 5, 8, 1.2, skin); // 배 위에 포갠 손
    // 머리: 베개(z 16) 위에 얼굴이 위로. 머리카락은 정수리 쪽과 아래로
    const hz = 14.5;
    add(26.5, -5.5, hz - 1, 3, 11, 9, hair);
    add(16, -5, hz, 11, 10, 9, skin);
    add(23, -5.3, hz + 8.6, 4, 10.6, 0.8, hair); // 앞머리
    add(19, -3.5, hz + 9, 1.2, 2.2, 0.5, eye); // 감은 눈
    add(19, 1.3, hz + 9, 1.2, 2.2, 0.5, eye);
    if (a.blush) {
      const bl = blushOf(skin);
      add(17.3, -4.2, hz + 9, 1.4, 1.8, 0.3, bl);
      add(17.3, 2.4, hz + 9, 1.4, 1.8, 0.3, bl);
    }
    return partsToPolys(parts, facing);
  }
  if (pose === 'lean') {
    // 빈백에 푹 기댄 자세: 엉덩이는 낮고, 상체는 뒤로 눕고, 다리는 앞으로 쭉
    const z = 6;
    const skirtEnd = skirt === 'longskirt' ? 12.2 : skirt ? 7.5 : 0;
    for (const s0 of [-5, 1]) {
      if (!split) add(0, s0, z, 12, 4, 5, bottom);
      else if (shorts) {
        add(0, s0, z, 8, 4, 5, bottom);
        add(8, s0, z, 4, 4, 5, skin);
      } else spanF(skirtEnd, 12, s0, z, 4, 5, thighC);
      add(12, s0, 0, 4, 4, 7, shinC);
      add(12, s0, 0, 6, 4, 3, shoes);
    }
    if (skirt) add(-1, -6.3, z, skirtEnd + 1, 12.6, 5.5, skirtColor);
    add(-9, -6, z + 4, 9, 12, 12, top);
    add(-6, -9, z + 6, 8, 3, 4, sleeve);
    add(-6, 6, z + 6, 8, 3, 4, sleeve);
    add(1, -8, z + 6, 3, 16, 3, skin);
    add(-16, -5, z + 10, 10, 10, 11, skin);
    add(-17, -5.5, z + 10, 3, 11, 12, hair);
    add(-16.5, -5.5, z + 19, 11, 11, 3, hair);
    return partsToPolys(parts, facing);
  }


  // 다리 + 신발
  /** 서 있을 때 치마 밑단 높이 */
  const hem = skirt === 'longskirt' ? 5 : dress ? 12 : 13;
  for (const side of [-1, 1] as const) {
    const s0 = side < 0 ? -5 : 1;
    if (sit) {
      // 의자 앉는 판(중심에서 ±8, 높이 15) 밖으로 무릎을 빼서 정강이가 판을 뚫지 않게
      if (wide) {
        add(-2, s0 - 0.5, base, 11.8, 5, 5.2, bottom);
        add(8.3, s0 - 0.5, 2, 4.2, 5, base - 2 + 2.2, bottom);
      } else if (!split) {
        add(-2, s0, base, 11.5, 4, 5, bottom); // 허벅지 (앞으로)
        add(8.5, s0, 3, 3.5, 4, base - 3 + 2, bottom); // 정강이
      } else if (shorts) {
        add(-2, s0, base, 8, 4, 5, bottom); // 반바지
        add(6, s0, base, 3.5, 4, 5, skin); // 무릎
        add(8.5, s0, 3, 3.5, 4, base - 3 + 2, skin);
      } else if (skirt === 'longskirt') {
        // 무릎까지 치마에 덮인다
      } else {
        add(6.5, s0, base, 3, 4, 5, thighC); // 치마 밖으로 나온 무릎
        add(8.5, s0, 3, 3.5, 4, base - 3 + 2, shinC);
      }
      add(8.5, s0, 0, 5.5, 4, 3, shoes);
    } else {
      const off = side < 0 ? swing : -swing;
      // 춤출 때 한쪽 무릎을 살짝 든다
      const up = dance && dance.leg === side ? 2.5 : 0;
      const lf = -2 + off + up * 0.4;
      const lz = 3 + bob + up;
      const lh = 19 - up * 0.4;
      if (!split) {
        if (wide) add(lf - 0.7, s0 - 0.7, lz - 1, 5.4, 5.4, lh + 1, bottom);
        else add(lf, s0, lz, 4, 4, lh, bottom);
      } else if (shorts) {
        add(lf, s0, lz, 4, 4, lh - 8, skin);
        add(lf - 0.3, s0 - 0.3, lz + lh - 8, 4.6, 4.6, 8, bottom);
      } else {
        // 치마 밑으로 보이는 다리만 (원피스는 무릎 아래 니삭스)
        const top0 = hem + 0.5;
        const sock = dress ? Math.min(lz + 8, top0) : lz;
        spanZ(lf, s0, lz, sock, 4, 4, shinC);
        spanZ(lf, s0, sock, top0, 4, 4, thighC);
      }
      add(lf, s0, 0 + bob + up, 6, 4, 3, shoes);
    }
  }
  // 치마 (다리와 같이 뛰고, 상체처럼 흔들리지는 않는다)
  if (skirt) {
    if (sit) {
      const l = skirt === 'longskirt' ? 13 : 10.5;
      add(-4, -6.5, base + 0.2, l, 13, 5.4, skirtColor);
      if (skirt === 'longskirt') add(8.6, -6.2, 3, 3.8, 12.4, base + 2.6, skirtColor); // 무릎 아래로 늘어진 자락
    } else if (skirt === 'longskirt') {
      add(-4.4, -7, hem, 8.8, 14, 8, skirtColor);
      add(-3.8, -6.5, hem + 8, 7.6, 13, 22 - hem - 8, skirtColor);
    } else {
      add(-4.2, -6.8, hem, 8.4, 13.6, 4, skirtColor);
      add(-3.6, -6.4, hem + 4, 7.2, 12.8, 22 - hem - 4, skirtColor);
      // 주름 (앞면에 세로줄)
      const pleat = shade(skirtColor, -0.16);
      for (const s of [-3.6, -0.35, 2.9]) add(4.2, s, hem + 0.2, 0.3, 0.7, 3.6, pleat);
    }
  }

  const zt = sit ? base + 3 : 22 + bob; // 몸통 시작 높이

  if (pose === 'sleep') {
    // 책상에 엎드려 자는 자세: 상체를 거의 눕히듯 숙여 책상 위로 팔과 머리를 올린다
    // (책상은 바라보는 쪽 한 칸 앞, 가장자리 f ≈ 16, 높이 ≈ 26)
    const legs = parts.length;
    add(-1, -6, zt, 7, 12, 8, top);
    add(3, -6, zt + 5, 12, 12, 6, top);
    add(12, -9, zt + 9, 12, 3, 3, sleeve);
    add(12, 6, zt + 9, 12, 3, 3, sleeve);
    add(22, -8, zt + 9, 4, 16, 3, sleeve);
    add(21.5, -6, zt + 9.2, 3, 3, 2.6, skin);
    add(21.5, 3, zt + 9.2, 3, 3, 2.6, skin);
    const zh = zt + 11.5;
    add(17, -5, zh, 11, 10, 9, skin);
    add(16.5, -5.5, zh + 6, 12, 11, 4.5, hair);
    add(16, -5.5, zh - 0.5, 2.5, 11, 9, hair);
    if (!out) return partsToPolys(parts, facing);
    out.upper = partsToPolys(parts.slice(legs), facing);
    return partsToPolys(parts.slice(0, legs), facing);
  }
  const legsEnd = parts.length;
  torso(add, ts, zt, top, bottom);
  add(-3, -6, zt - 2, 6, 12, 2, shade(dress ? top : bottom, -0.1)); // 허리

  // 팔: 위는 소매, 아래는 손
  const handOff = sit ? 3 : swing;
  if (act) actArms(add, act, frame, zt, sleeve, skin, dance, longSleeve);
  else for (const side of [-1, 1] as const) {
    const s0 = side < 0 ? -9 : 6;
    const off = sit ? 3 : side < 0 ? -swing : swing;
    // 팔을 앞으로 뻗고 손이 번갈아 살짝 오르내린다
    const tap = typing && (frame + (side < 0 ? 0 : 1)) % 2 ? 0.8 : 0;
    if (longSleeve) {
      if (typing) {
        add(-2 + off, s0, zt + 8, 4, 3, 10, sleeve);
        add(2 + off, s0, zt + 5 + tap, 4.2, 3, 4, sleeve);
        add(6 + off, s0 + 0.25, zt + 5.3 + tap, 2, 2.5, 3.4, skin);
      } else {
        add(-2 + off, s0, zt + 3.5, 4, 3, 1.6, CUFFED.includes(ts) ? shade(sleeve, -0.1) : sleeve); // 소맷부리
        add(-2 + off, s0, zt + 5.1, 4, 3, 12.9, sleeve);
        add(-1.75 + off, s0 + 0.25, zt + 1.2, 3.5, 2.5, 2.6, skin);
      }
      continue;
    }
    add(-2 + off, s0, zt + 8, 4, 3, 10, sleeve);
    if (ts === 'stripe') add(-2.15 + off, s0 - 0.15, zt + 12, 4.3, 3.3, 1.6, stripeOf(top), 0, true);
    if (typing) add(2 + off, s0, zt + 5 + tap, 6, 3, 4, skin);
    else add(-2 + off, s0, zt + 2, 4, 3, 6, skin);
  }

  // 머리
  const zh = zt + 18;
  add(-5, -5, zh, 10, 10, 12, skin);
  face(add, a.eyes ?? 'dot', zh, eye);
  if (a.blush) {
    const bl = blushOf(skin);
    add(5, -4.6, zh + 3.3, 0.4, 1.9, 1.1, bl);
    add(5, 2.7, zh + 3.3, 0.4, 1.9, 1.1, bl);
  }

  // 머리카락
  const hat = items.some((i) => i.slot === 'hat');
  hairParts(add, a.hairStyle, zh, hair, skin, top, hat);

  // 장비
  for (const item of items) {
    for (const p of item.parts) {
      if (p.anchor === 'head') add(p.f, p.s, zh + p.z, p.fl, p.sl, p.h, p.color);
      else if (p.anchor === 'body') add(p.f, p.s, zt + p.z, p.fl, p.sl, p.h, p.color);
      else if (!act) add(-2 + handOff + p.f, 6 + p.s, zt + 2 + p.z, p.fl, p.sl, p.h, p.color); // 동작 중엔 손이 바빠서 손 아이템은 잠깐 내려 둔다
    }
  }

  if (act) {
    // 상체 흔들기(춤), 고개 까딱(기타), 점프(만세)
    const sway = dance?.sway ?? 0;
    const nod = act === 'guitar' && frame % 2 ? 0.6 : 0;
    const jump = act === 'cheer' ? CHEER_LIFT[frame % CHEER_LIFT.length]! : (dance?.hop ?? 0);
    parts.forEach((p, i) => {
      p.z += jump;
      if (i < legsEnd) return;
      p.s += sway;
      p.z += nod;
    });
  }

  return partsToPolys(parts, facing);
}

/** 셔츠·블라우스 흰색 */
const SHIRT = 0xf4f1ea;
/** 긴팔 상의 */
const LONG_SLEEVE: readonly TopStyle[] = ['hoodie', 'sweater', 'cardigan', 'vest', 'blazer', 'jacket'];
/** 소맷부리에 시보리(짙은 띠)가 있는 상의 */
const CUFFED: readonly TopStyle[] = ['hoodie', 'sweater', 'cardigan', 'jacket'];

const lum = (c: number) => (0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;
const mix = (x: number, y: number, t: number) => {
  const ch = (sh: number) => Math.round(((x >> sh) & 255) * (1 - t) + ((y >> sh) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
const blushOf = (skin: number) => mix(skin, 0xff6f86, 0.38);
/** 줄무늬 색: 밝은 옷엔 남색, 어두운 옷엔 흰색 */
const stripeOf = (top: number) => (lum(top) > 0.72 ? 0x2c3a5e : 0xf4f1ea);
/** 넥타이는 하의 색. 셔츠랑 너무 비슷하면 진하게 */
const tieOf = (shirt: number, bottom: number) => {
  const d = Math.abs(lum(shirt) - lum(bottom));
  return d < 0.18 ? shade(bottom, -0.45) : bottom;
};

/** 상의 몸통 + 종류별 디테일 (앞면 f=3 위에 얇게 얹는다) */
function torso(add: Add, ts: TopStyle, zt: number, top: number, bottom: number) {
  const F = 3;
  const band = (z: number, h: number, c: number, grow = 0.15) => add(-3 - grow, -6 - grow, zt + z, 6 + grow * 2, 12 + grow * 2, h, c, 0, true);
  const hem = (c: number) => band(0, 1.8, c); // 밑단 시보리
  switch (ts) {
    case 'tee':
      add(-3, -6, zt, 6, 12, 18, top);
      break;
    case 'stripe': {
      add(-3, -6, zt, 6, 12, 18, top);
      const sc = stripeOf(top);
      for (const z of [3, 7.5, 12]) band(z, 1.6, sc);
      break;
    }
    case 'shirt': {
      add(-3, -6, zt, 6, 12, 18, top);
      const col = shade(top, lum(top) > 0.8 ? -0.06 : 0.22);
      add(F, -3.1, zt + 15.4, 0.45, 2.3, 2.4, col); // 칼라
      add(F, 0.8, zt + 15.4, 0.45, 2.3, 2.4, col);
      const tie = tieOf(top, bottom);
      add(F, -0.8, zt + 15.6, 0.45, 1.6, 1.6, tie); // 매듭
      add(F, -0.55, zt + 6.5, 0.4, 1.1, 9.2, tie);
      break;
    }
    case 'hoodie':
      add(-3, -6, zt, 6, 12, 18, top);
      hem(shade(top, -0.1));
      add(-5.4, -4.5, zt + 13.5, 2.6, 9, 5, shade(top, -0.07)); // 등 뒤 모자
      add(F, -3.5, zt + 2.5, 0.35, 7, 5, shade(top, -0.08)); // 앞주머니
      add(F, -2, zt + 11, 0.4, 0.6, 5, 0xf4efe6); // 끈
      add(F, 1.4, zt + 11, 0.4, 0.6, 5, 0xf4efe6);
      break;
    case 'sweater': {
      add(-3, -6, zt, 6, 12, 18, top);
      hem(shade(top, -0.1));
      const cable = shade(top, -0.1);
      add(F, -3.4, zt + 3, 0.3, 0.9, 12.5, cable); // 꽈배기 무늬
      add(F, 2.5, zt + 3, 0.3, 0.9, 12.5, cable);
      add(F, -0.45, zt + 3, 0.3, 0.9, 12.5, cable);
      break;
    }
    case 'cardigan': {
      add(-3, -6, zt, 6, 12, 18, top);
      hem(shade(top, -0.1));
      const inner = lum(top) > 0.78 ? 0x3a3340 : SHIRT;
      add(F, -1.5, zt + 1.8, 0.35, 3, 16.2, inner); // 안에 입은 티
      for (const z of [4, 8.5, 13]) add(F + 0.05, -2.6, zt + z, 0.35, 0.9, 0.9, shade(top, -0.35)); // 단추
      break;
    }
    case 'vest': {
      // 흰 셔츠 위에 니트 조끼 + 넥타이
      add(-3, -6, zt, 6, 12, 18, SHIRT);
      band(0, 15, top);
      band(0, 1.6, shade(top, -0.1), 0.25);
      add(F + 0.15, -1.8, zt + 11.5, 0.3, 3.6, 3.5, SHIRT); // V넥
      add(F + 0.15, -1, zt + 9.6, 0.3, 2, 2, SHIRT);
      const tie = tieOf(SHIRT, bottom);
      add(F, -0.7, zt + 15.6, 0.45, 1.4, 1.5, tie);
      add(F + 0.45, -0.5, zt + 8.2, 0.3, 1, 7.4, tie);
      break;
    }
    case 'blazer': {
      // 교복 재킷: 흰 셔츠 V + 넥타이 + 라펠 + 금단추 + 명찰
      add(-3, -6, zt, 6, 12, 18, top);
      add(F, -1.8, zt + 11, 0.35, 3.6, 7, SHIRT);
      add(F, -1, zt + 8, 0.35, 2, 3, SHIRT);
      add(F + 0.35, -0.5, zt + 7.5, 0.3, 1, 9.8, tieOf(SHIRT, bottom));
      const lapel = shade(top, -0.16);
      add(F + 0.35, -2.9, zt + 9, 0.3, 1.1, 8.5, lapel);
      add(F + 0.35, 1.8, zt + 9, 0.3, 1.1, 8.5, lapel);
      add(F + 0.35, -0.5, zt + 3.8, 0.3, 1, 1, 0xd9b46a);
      add(F + 0.35, 3.3, zt + 11, 0.3, 1.8, 0.9, 0xf4f1ea); // 명찰
      break;
    }
    case 'jacket':
      // 점퍼: 지퍼 + 가슴 주머니 + 밑단 시보리
      add(-3, -6, zt, 6, 12, 18, top);
      hem(shade(top, -0.14));
      add(F, -0.3, zt + 1.6, 0.4, 0.6, 16, 0xc9c9cf);
      add(F, -4.8, zt + 9, 0.35, 2.6, 3, shade(top, -0.1));
      add(F, 2.2, zt + 9, 0.35, 2.6, 3, shade(top, -0.1));
      add(-3.2, -6.2, zt + 16.6, 6.4, 12.4, 1.6, shade(top, -0.14)); // 어깨 칼라
      break;
    case 'dress':
      // 원피스: 흰 카라 + 허리 리본
      add(-3, -6, zt, 6, 12, 18, top);
      band(4, 1.4, shade(top, -0.2));
      add(F + 0.15, -1.4, zt + 3.7, 0.4, 2.8, 2, shade(top, -0.26));
      add(F, -3.1, zt + 15.8, 0.4, 2.6, 2, 0xf8f4ec);
      add(F, 0.5, zt + 15.8, 0.4, 2.6, 2, 0xf8f4ec);
      break;
  }
}

/** 눈. 얼굴 앞면(f=5)에 얇게 붙인다. d 는 하이라이트가 눈동자 위로 오게 하는 그리기 순서 보정 */
function face(add: Add, eyes: EyeStyle, zh: number, eye: number) {
  const W = 0xffffff;
  const iris = 0x4a3858;
  for (const sx of [-3.5, 1.5]) {
    const outer = sx < 0 ? -1 : 1;
    switch (eyes) {
      case 'dot':
        add(5, sx, zh + 5, 0.6, 2, 2.5, eye);
        break;
      case 'sparkle':
      case 'lash':
        add(5, sx, zh + 4.5, 0.6, 2, 3.2, eye);
        add(5.05, sx, zh + 4.5, 0.6, 2, 1.1, iris, 1.5);
        add(5.1, sx + 0.25, zh + 6.2, 0.6, 0.85, 0.85, W, 2.5);
        if (eyes === 'lash') add(5.05, outer < 0 ? sx - 0.7 : sx, zh + 7.4, 0.6, 2.7, 0.7, eye, 1);
        break;
      case 'smile':
        // ^^ 웃는 눈
        add(5, sx - 0.1, zh + 5.1, 0.4, 0.8, 0.9, eye);
        add(5, sx + 0.6, zh + 5.8, 0.4, 0.8, 0.9, eye, 0.5);
        add(5, sx + 1.3, zh + 5.1, 0.4, 0.8, 0.9, eye);
        break;
      case 'calm':
        // 살짝 내리깐 눈 + 속눈썹 선
        add(5, sx, zh + 4.8, 0.6, 2, 1.7, eye);
        add(5.05, sx - 0.25, zh + 6.4, 0.6, 2.5, 0.7, eye, 1);
        add(5.1, sx + 0.3, zh + 5.5, 0.6, 0.7, 0.7, W, 2.5);
        break;
    }
  }
}

/** 헤어스타일. 머리(skin 상자)는 f -5~5, s -5~5, z zh~zh+12 */
function hairParts(add: Add, style: HairStyle, zh: number, hair: number, skin: number, top: number, hat: boolean) {
  const hairTop = () => add(-5.5, -5.5, zh + 9, 11, 11, 4.5, hair);
  const back = (z = 4, h = 5) => add(-5.5, -5.5, zh + z, 4, 11, h, hair);
  const bangs = (z = 8.2, h = 1.6) => add(3, -5.5, zh + z, 2.6, 11, h, hair);
  const dark = shade(hair, -0.18);
  switch (style) {
    case 'short':
      hairTop();
      back(); // 뒤
      add(-2, -5.5, zh + 7, 5, 1.5, 2, hair); // 옆머리
      add(-2, 4, zh + 7, 5, 1.5, 2, hair);
      break;
    case 'long':
      hairTop();
      add(-5.5, -5.5, zh - 10, 4, 11, 19, hair);
      add(-2, -5.5, zh - 2, 5, 1.5, 11, hair);
      add(-2, 4, zh - 2, 5, 1.5, 11, hair);
      break;
    case 'bob':
      hairTop();
      add(-5.5, -5.5, zh + 1, 4, 11, 8, hair);
      add(-2, -6, zh + 1, 7, 1.5, 8, hair);
      add(-2, 4.5, zh + 1, 7, 1.5, 8, hair);
      add(3, -5.5, zh + 9, 2.5, 11, 2.5, hair); // 앞머리
      break;
    case 'spiky':
      hairTop();
      back();
      add(-4, -4, zh + 13, 3, 3, 3, hair);
      add(-1, 1, zh + 13, 3, 3, 4, hair);
      add(1, -3, zh + 13, 3, 3, 2.5, hair);
      break;
    case 'sidepart':
      // 쉼표머리: 한쪽으로 넘긴 앞머리 끝이 살짝 말린다
      hairTop();
      back(3, 6);
      add(-2, -5.7, zh + 5, 5.5, 1.6, 4, hair);
      add(-2, 4.1, zh + 5, 5.5, 1.6, 4, hair);
      add(3, -5.5, zh + 7.7, 2.6, 6, 2, hair);
      add(3.6, -5.3, zh + 6.4, 2, 1.8, 1.6, hair);
      add(4.6, 0.6, zh + 10.4, 1.2, 4.8, 2.2, shade(hair, 0.1)); // 넘긴 결
      break;
    case 'mash':
      // 바가지(댄디) 머리: 둥글게 덮고 앞머리가 눈썹까지
      add(-5.6, -5.6, zh + 8, 11.2, 11.2, 5, hair);
      add(-4.5, -4.5, zh + 13, 9, 9, 1, hair);
      add(-5.6, -5.6, zh + 2.5, 4.2, 11.2, 6, hair);
      add(-1.5, -5.8, zh + 3, 6, 1.6, 6, hair);
      add(-1.5, 4.2, zh + 3, 6, 1.6, 6, hair);
      add(3, -5.6, zh + 7.8, 2.7, 11.2, 1.8, hair);
      break;
    case 'twoblock': {
      // 투블럭: 옆·뒤는 짧게 쳐서 살짝 비치고, 위는 볼륨
      const shaved = mix(hair, skin, 0.45);
      add(-5.3, -5.3, zh + 4.5, 8.3, 10.6, 4.6, shaved);
      add(-5.7, -5.7, zh + 8.8, 11.4, 11.4, 4.8, hair);
      add(3, -5, zh + 7.8, 2.9, 7.5, 2, hair);
      add(-3, -3, zh + 13.4, 6, 5, 1.2, hair);
      break;
    }
    case 'wolf':
      // 울프컷: 층진 옆머리 + 목덜미로 내려오는 뒷머리 + 삐죽한 앞머리
      hairTop();
      back(3, 6.5);
      add(-5.8, -4, zh - 2, 2.8, 8, 5.5, hair);
      add(-1.5, -5.8, zh + 3.5, 5, 1.5, 5.5, hair);
      add(-1.5, 4.3, zh + 3.5, 5, 1.5, 5.5, hair);
      add(0.5, -5.8, zh + 2, 2.5, 1.4, 2, hair);
      add(0.5, 4.4, zh + 2, 2.5, 1.4, 2, hair);
      add(3, -5.2, zh + 8, 2.5, 3, 1.6, hair);
      add(3, -1.4, zh + 7.7, 2.5, 2.6, 1.9, hair);
      add(3, 2.2, zh + 8.2, 2.5, 3, 1.4, hair);
      break;
    case 'buzz':
      // 짧게 민 머리
      add(-5.25, -5.25, zh + 8.5, 10.5, 10.5, 3.9, hair);
      add(-5.25, -5.25, zh + 4, 3, 10.5, 4.5, hair);
      break;
    case 'curly':
      // 뽀글 곱슬: 둥글게 부푼 덩어리들
      add(-6, -6, zh + 8.5, 12, 12, 5, hair);
      add(-6.2, -6, zh + 2, 4, 12, 7, hair);
      add(-4.5, -6.6, zh + 3.5, 6.5, 1.6, 5.5, hair);
      add(-4.5, 5, zh + 3.5, 6.5, 1.6, 5.5, hair);
      if (!hat) {
        for (const [f, s] of [[-3.5, -4], [0.5, -4.5], [-3.5, 1], [0.5, 1.5], [-1.5, -1.5]] as const) add(f, s, zh + 13.5, 3.2, 3, 1.4, hair);
      }
      add(4.6, -5.5, zh + 8, 1.4, 3, 1.8, hair);
      add(4.6, -1.3, zh + 7.6, 1.4, 3, 2, hair);
      add(4.6, 2.7, zh + 8, 1.4, 2.8, 1.8, hair);
      break;
    case 'ponytail':
      // 포니테일: 뒤로 묶고 상의 색 곱창 밴드
      hairTop();
      back(4, 5.5);
      add(-2, -5.5, zh + 6, 5, 1.5, 3, hair);
      add(-2, 4, zh + 6, 5, 1.5, 3, hair);
      add(3, -5.5, zh + 8.2, 2.6, 5, 1.6, hair);
      add(-7, -1.6, zh + 7, 1.7, 3.2, 2.4, top); // 곱창 밴드
      add(-7.8, -1.6, zh - 2.5, 2.8, 3.2, 10, hair);
      add(-7.4, -1.1, zh - 5.5, 2.2, 2.2, 3, hair);
      break;
    case 'twintail':
      // 트윈테일: 양옆 높게 묶어 늘어뜨림
      hairTop();
      back(4, 5.5);
      bangs();
      for (const side of [-1, 1] as const) {
        const so = side < 0 ? -8.4 : 5.8;
        add(-3.2, side < 0 ? -7 : 5.4, zh + 8.6, 2.6, 1.6, 2.2, top); // 끈
        add(-4.8, so, zh - 4.5, 2.6, 2.6, 13, hair);
        add(-4.4, so + 0.3, zh - 6.8, 2, 2, 2.4, hair);
      }
      break;
    case 'bun':
      // 똥머리
      hairTop();
      back(4, 5.5);
      add(-2, -5.5, zh + 6, 5, 1.5, 3, hair);
      add(-2, 4, zh + 6, 5, 1.5, 3, hair);
      add(3, -5.5, zh + 8.4, 2.6, 4.5, 1.4, hair);
      if (!hat) {
        add(-3.5, -2.5, zh + 13.5, 5, 5, 4, hair);
        add(-3, -2, zh + 13.5, 4, 4, 0.8, dark);
      }
      break;
    case 'hime':
      // 히메컷: 일자 앞머리 + 볼 옆에서 자른 옆머리 + 긴 뒷머리
      hairTop();
      add(-5.5, -5.5, zh - 10, 4, 11, 19, hair);
      add(-2.5, -5.8, zh - 8, 4.5, 1.4, 15, hair);
      add(-2.5, 4.4, zh - 8, 4.5, 1.4, 15, hair);
      add(2, -6, zh + 2.5, 3.6, 1.6, 7, hair);
      add(2, 4.4, zh + 2.5, 3.6, 1.6, 7, hair);
      bangs(8, 1.8);
      break;
    case 'wavy':
      // 굵은 웨이브 긴 머리
      hairTop();
      add(-5.5, -5.5, zh - 10, 4, 11, 19, hair);
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? -5.6 : 4.1;
        const o = side < 0 ? -0.5 : 0.5;
        add(-2, s, zh + 3, 5, 1.5, 6, hair);
        add(-2.3, s + o, zh - 1.5, 4.5, 1.5, 4.5, hair);
        add(-1.8, s, zh - 6, 4.5, 1.5, 4.5, hair);
        add(-2.4, s + o, zh - 9, 4.4, 1.5, 3, hair);
      }
      add(3, -5.5, zh + 8.2, 2.6, 6.5, 1.8, hair);
      break;
    case 'braids':
      // 양갈래 땋은 머리: 어깨 앞으로 내려온다
      hairTop();
      back(3, 6);
      bangs(8.3, 1.4);
      for (const side of [-1, 1] as const) {
        const s = side < 0 ? -6.2 : 4.7;
        add(-1, s, zh - 0.5, 5, 1.5, 9.5, hair);
        const bs = side < 0 ? -6.1 : 3.7;
        add(3, bs, zh - 3.3, 2.2, 2.4, 3, hair);
        add(3.1, bs + 0.3, zh - 6.3, 2, 2.2, 3, dark);
        add(3, bs, zh - 9, 2.2, 2.4, 2.7, hair);
        add(3.2, bs + 0.5, zh - 10, 1.8, 1.4, 1, top); // 끈
      }
      break;
  }
}

type Add = (f: number, s: number, z: number, fl: number, sl: number, h: number, color: number, d?: number, nt?: boolean) => void;
type ArmPose = 'down' | 'up' | 'out' | 'clap';

/** 춤 8박자: 상체 기울기, 드는 다리(-1 왼, 1 오른, 0 없음), 양팔 모양, 깡충 높이 */
const DANCE: { sway: number; leg: -1 | 0 | 1; l: ArmPose; r: ArmPose; hop: number }[] = [
  { sway: -1.2, leg: -1, l: 'up', r: 'out', hop: 0 },
  { sway: 0, leg: 0, l: 'out', r: 'out', hop: 0 },
  { sway: 1.2, leg: 1, l: 'out', r: 'up', hop: 0 },
  { sway: 0, leg: 0, l: 'clap', r: 'clap', hop: 0 },
  { sway: -1.2, leg: -1, l: 'up', r: 'out', hop: 0 },
  { sway: 0, leg: 0, l: 'out', r: 'out', hop: 0 },
  { sway: 0, leg: 0, l: 'up', r: 'up', hop: 2.5 },
  { sway: 0, leg: 0, l: 'clap', r: 'clap', hop: 0 },
];
/** 만세 점프 높이 (살짝 움츠렸다가 폴짝) */
const CHEER_LIFT = [0, 0, 3, 5.5, 3, 0];

const GUITAR = { body: 0xd0904e, side: 0x8f5a2c, hole: 0x2e1c12, neck: 0x6b4426, head: 0x3a2416 };

/** 동작 중인 팔 (+기타). 왼팔 s0=-9, 오른팔 s0=6 */
/** long 이면 긴소매: 손목까지 소매 색, 손은 작게 */
function actArms(add: Add, act: ActId, frame: number, zt: number, top: number, skin: number, dance: (typeof DANCE)[number] | null, long = false) {
  const arm = (side: -1 | 1, kind: ArmPose, wiggle = 0) => {
    const s0 = side < 0 ? -9 : 6;
    if (kind === 'up') {
      // 팔을 머리 옆으로 쭉 올린다
      if (long) {
        add(-2, s0, zt + 15, 4, 3, 11.5, top);
        add(-1.75, s0 + wiggle + 0.25, zt + 26.5, 3.5, 2.5, 2.5, skin);
      } else {
        add(-2, s0, zt + 15, 4, 3, 9, top);
        add(-2, s0 + wiggle, zt + 23.5, 4, 3, 5, skin);
      }
    } else if (kind === 'out') {
      // 옆으로 쭉 편 팔
      if (long) {
        add(-2, side < 0 ? -14 : 6, zt + 14, 4, 8, 3.5, top);
        add(-1.75, side < 0 ? -15.5 : 14, zt + 14.25, 3.5, 1.5, 3, skin);
      } else {
        add(-2, side < 0 ? -12 : 6, zt + 14, 4, 6, 3.5, top);
        add(-2, side < 0 ? -15 : 12, zt + 14, 4, 3, 3.5, skin);
      }
    } else if (kind === 'clap') {
      // 가슴 앞에서 짝
      add(0, s0, zt + 9, 4, 3, 9, top);
      if (long) {
        add(4, side < 0 ? -3.5 : 0.5, zt + 9, 2, 3, 4, top);
        add(6, side < 0 ? -3.25 : 0.5, zt + 9.25, 2, 2.75, 3.5, skin);
      } else add(4, side < 0 ? -3.5 : 0.5, zt + 9, 4, 3, 4, skin);
    } else if (long) {
      add(-2, s0, zt + 3.5, 4, 3, 14.5, top);
      add(-1.75, s0 + 0.25, zt + 1.2, 3.5, 2.5, 2.6, skin);
    } else {
      add(-2, s0, zt + 8, 4, 3, 10, top);
      add(-2, s0, zt + 2, 4, 3, 6, skin);
    }
  };
  if (act === 'dance' && dance) {
    arm(-1, dance.l);
    arm(1, dance.r);
  } else if (act === 'cheer') {
    // 만세: 두 팔 번쩍, 뛰어오를 때 손을 흔든다
    const w = frame % 2 ? 0.8 : -0.8;
    arm(-1, 'up', -w);
    arm(1, 'up', w);
  } else if (act === 'wave') {
    // 오른손을 들어 좌우로 흔든다
    arm(-1, 'down');
    arm(1, 'up', [0, 1.6, 0, -1.2][frame % 4]!);
  } else if (act === 'guitar') {
    // 작은 통기타를 몸 앞에 비스듬히 (몸통은 오른쪽 아래, 넥은 왼쪽 위로)
    add(3, -3, zt + 2, 3, 8, 8, GUITAR.side);
    add(3.6, -2.4, zt + 2.6, 2.6, 6.8, 6.8, GUITAR.body);
    add(6.1, -0.2, zt + 5, 0.6, 2.4, 2.4, GUITAR.hole);
    add(4, -5.5, zt + 8.5, 1.8, 2.5, 2, GUITAR.neck);
    add(4, -8, zt + 10, 1.8, 2.5, 2, GUITAR.neck);
    add(4, -10.5, zt + 11.5, 1.8, 2.5, 2, GUITAR.neck);
    add(3.8, -13, zt + 12.8, 2.2, 2.8, 2.6, GUITAR.head);
    // 왼손은 넥을 잡고
    add(-1, -9, zt + 9, 4, 3, 9, top);
    add(3, -10.2, zt + 9.8, 3, 2.6, 3, skin);
    // 오른손은 줄을 튕긴다 (위아래로)
    const strum = [0, 2, 0, -1.5][frame % 4]!;
    add(0, 6, zt + 6, 4, 3, 10, top);
    add(5.6, 2.5, zt + 5.5 + strum, 3, 3, 3, skin);
  }
}

const projPt = (x: number, y: number, z: number): [number, number] => [x - y, (x + y) / 2 - z];

/**
 * 로컬 상자들을 angle 만큼 돌려서 그린다. 45도 같은 비스듬한 방향도 되도록 상자를 직접 회전·투영한다.
 * 로컬 (f, s): 앞쪽 = (cos, sin), 오른쪽 = (sin, -cos)
 */
export function partsToPolys(parts: Part[], facing: Facing | number): Poly[] {
  const a = typeof facing === 'number' ? facing : FACING_ANGLE[facing];
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const W = (f: number, s: number): [number, number] => [f * ca + s * sa, f * sa - s * ca];
  const boxes = parts.map((p) => {
    const c = [W(p.f, p.s), W(p.f + p.fl, p.s), W(p.f + p.fl, p.s + p.sl), W(p.f, p.s + p.sl)];
    const cx = (c[0]![0] + c[2]![0]) / 2;
    const cy = (c[0]![1] + c[2]![1]) / 2;
    return { c, cx, cy, z: p.z, h: p.h, color: p.color, d: p.d ?? 0, nt: p.nt };
  });
  // 화가 순서: 뒤(x+y 작은 것) → 앞, 같은 위치면 아래 → 위.
  // 거의 같은 위치(머리·머리카락처럼 겹친 칸)는 부동소수 오차로 앞뒤가 뒤집히지 않게 z 로 가른다
  // (춤 등으로 상체가 흔들리면 x+y 에 미세 오차가 생겨, 이게 없으면 머리카락이 머리 뒤로 가 '머리가 벗겨진다')
  boxes.sort((A, B) => {
    const d = A.cx + A.cy + A.d - (B.cx + B.cy + B.d);
    return Math.abs(d) > 1e-6 ? d : A.z - B.z;
  });
  const out: Poly[] = [];
  for (const b of boxes) {
    const z0 = b.z;
    const z1 = b.z + b.h;
    // 옆면: 바깥 법선이 카메라 쪽(+x 또는 +y)을 보는 면만
    for (let i = 0; i < 4; i++) {
      const p0 = b.c[i]!;
      const p1 = b.c[(i + 1) % 4]!;
      let nx = p1[1] - p0[1];
      let ny = -(p1[0] - p0[0]);
      // 법선이 상자 바깥(중심 반대쪽)을 향하도록
      const ox = (p0[0] + p1[0]) / 2 - b.cx;
      const oy = (p0[1] + p1[1]) / 2 - b.cy;
      if (nx * ox + ny * oy < 0) {
        nx = -nx;
        ny = -ny;
      }
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      if (nx + ny <= 0.001) continue;
      // 왼쪽(+y) 면은 기본색, 오른쪽(+x) 면은 어둡게. 비스듬한 면은 그 사이
      const amt = -0.1 * (1 + nx - ny);
      const col = shade(b.color, amt);
      const lo = shade(b.color, amt - 0.08);
      out.push({ color: col, pts: [projPt(p0[0], p0[1], z0), projPt(p1[0], p1[1], z0), projPt(p1[0], p1[1], z1), projPt(p0[0], p0[1], z1)], colors: b.h >= 6 ? [lo, lo, col, col] : undefined });
    }
    if (!b.nt) out.push({ color: shade(b.color, 0.12), pts: b.c.map(([x, y]) => projPt(x, y, z1)) });
  }
  return out;
}

/** 아이템만 따로 (상점 아이콘용) */
export function itemPolys(item: ItemDef, facing: Facing = 'pr'): Poly[] {
  return partsToPolys(
    item.parts.map((p) => ({ f: p.f, s: p.s, z: p.z, fl: p.fl, sl: p.sl, h: p.h, color: p.color })),
    facing,
  );
}

/** 그림자 타원 크기 등 공용 상수 */
export const AVATAR_HEIGHT = 56;
