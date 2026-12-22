import { describe, expect, it } from 'vitest';
import { BOTTOM_STYLES, DEFAULT_APPEARANCE, EYE_STYLES, HAIR_STYLES, PALETTES, TOP_STYLES, normalizeAppearance, randomAppearance } from './avatar';

describe('normalizeAppearance', () => {
  const legacy = { skin: 4, hair: 7, hairStyle: 'spiky' as const, top: 7, bottom: 7, shoes: 3 };

  it('keeps legacy (6-field) looks and fills new fields with the old look', () => {
    expect(normalizeAppearance(legacy)).toEqual({ ...legacy, topStyle: 'tee', bottomStyle: 'pants', eyes: 'dot', blush: false });
  });

  it('keeps the original palette entries and hair styles in place', () => {
    expect(PALETTES.skin.slice(0, 5)).toEqual([0xf6d2b0, 0xeab98f, 0xd39a6a, 0xa8714a, 0x7a4e32]);
    expect(PALETTES.hair.slice(0, 8)).toEqual([0x2b2321, 0x5a3524, 0x8a4b2a, 0xd9672b, 0xf0c94a, 0xe8e2d4, 0x4a6fd1, 0xd45a9a]);
    expect(PALETTES.top.slice(0, 8)).toEqual([0xf4f4f0, 0x4fa3e0, 0xf0c83a, 0x2f2f38, 0xe05a4a, 0x46b07a, 0xd977b0, 0x8a6ff0]);
    expect(PALETTES.bottom.slice(0, 8)).toEqual([0x2a2f5a, 0x2b2b30, 0xd8a640, 0x8a5a34, 0x3f6fa8, 0x7a3c8a, 0xc8473c, 0xe8e2d4]);
    expect(PALETTES.shoes.slice(0, 4)).toEqual([0x3a2620, 0x1e1e24, 0xf4f4f0, 0xc8473c]);
    expect(HAIR_STYLES.slice(0, 4)).toEqual(['short', 'long', 'spiky', 'bob']);
    expect(HAIR_STYLES.length).toBeGreaterThanOrEqual(12);
  });

  it('accepts the new styles and rejects unknown ones', () => {
    const a = normalizeAppearance({ ...legacy, hairStyle: 'twintail', topStyle: 'hoodie', bottomStyle: 'skirt', eyes: 'lash', blush: true, top: 20, hair: 15 });
    expect(a).toMatchObject({ hairStyle: 'twintail', topStyle: 'hoodie', bottomStyle: 'skirt', eyes: 'lash', blush: true, top: 20, hair: 15 });
    const b = normalizeAppearance({ ...legacy, topStyle: 'tux', bottomStyle: 1, eyes: null, blush: 'yes' } as never);
    expect(b).toMatchObject({ topStyle: 'tee', bottomStyle: 'pants', eyes: 'dot', blush: false });
  });

  it('is idempotent and defaults empty input', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    const r = randomAppearance();
    expect(normalizeAppearance(r)).toEqual(r);
    expect(normalizeAppearance(normalizeAppearance(legacy))).toEqual(normalizeAppearance(legacy));
  });

  it('random looks stay inside the lists', () => {
    for (let i = 0; i < 200; i++) {
      const r = randomAppearance();
      expect(TOP_STYLES).toContain(r.topStyle);
      expect(BOTTOM_STYLES).toContain(r.bottomStyle);
      expect(EYE_STYLES).toContain(r.eyes);
      expect(r.hair).toBeLessThan(PALETTES.hair.length);
    }
  });
});
