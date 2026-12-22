import { describe, expect, it } from 'vitest';
import { appearanceKey, nicknameKey, normalizeNickname } from './unique';

describe('nicknameKey', () => {
  it('ignores case, spaces and full-width forms', () => {
    expect(nicknameKey('Doit')).toBe(nicknameKey(' d o I T '));
    expect(nicknameKey('ＤＯＩＴ')).toBe(nicknameKey('doit'));
    expect(nicknameKey('철 수')).toBe(nicknameKey('철수'));
    expect(nicknameKey('철​수')).toBe(nicknameKey('철수'));
    expect(nicknameKey('철수')).not.toBe(nicknameKey('영희'));
  });

  it('returns empty for names with only invisible characters', () => {
    expect(normalizeNickname(' ​ㅤ ')).toBe('');
    expect(nicknameKey('   ')).toBe('');
  });

  it('is a safe Firestore document id', () => {
    for (const n of ['a/b', '.', '..', '__x__', '철수', 'a.b_c']) {
      const k = nicknameKey(n);
      expect(k).not.toContain('/');
      expect(k).not.toMatch(/^\.\.?$/);
      expect(k).not.toMatch(/^__.*__$/);
      expect(k.length).toBeGreaterThan(0);
    }
  });

  it('keeps different names apart after encoding', () => {
    expect(nicknameKey('a.b')).not.toBe(nicknameKey('a_b'));
    expect(nicknameKey('a/b')).not.toBe(nicknameKey('ab'));
  });
});

describe('appearanceKey', () => {
  const a = { skin: 1, hair: 2, hairStyle: 'bob' as const, top: 3, bottom: 4, shoes: 1 };

  it('uses only the 6 appearance fields', () => {
    expect(appearanceKey(a)).toBe('1-2-bob-3-4-1');
    expect(appearanceKey({ ...a, extra: 1 } as typeof a)).toBe('1-2-bob-3-4-1');
    expect(appearanceKey({ ...a, top: 4 })).not.toBe(appearanceKey(a));
  });

  it('keeps legacy keys identical when new fields are default or missing', () => {
    expect(appearanceKey({ ...a, topStyle: 'tee', bottomStyle: 'pants', eyes: 'dot', blush: false })).toBe('1-2-bob-3-4-1');
    expect(appearanceKey({ ...a, topStyle: 'nope' } as never)).toBe('1-2-bob-3-4-1');
  });

  it('appends new fields only when they differ from the default', () => {
    expect(appearanceKey({ ...a, topStyle: 'hoodie' })).toBe('1-2-bob-3-4-1-t=hoodie');
    expect(appearanceKey({ ...a, bottomStyle: 'skirt', blush: true })).toBe('1-2-bob-3-4-1-b=skirt-c=1');
    expect(appearanceKey({ ...a, topStyle: 'cardigan', bottomStyle: 'wide', eyes: 'lash', blush: true })).toBe('1-2-bob-3-4-1-t=cardigan-b=wide-e=lash-c=1');
    expect(appearanceKey({ ...a, eyes: 'smile' })).not.toBe(appearanceKey(a));
  });

  it('ignores the hidden bottom style under a dress', () => {
    expect(appearanceKey({ ...a, topStyle: 'dress', bottomStyle: 'wide' })).toBe(appearanceKey({ ...a, topStyle: 'dress', bottomStyle: 'skirt' }));
    expect(appearanceKey({ ...a, topStyle: 'dress', bottomStyle: 'wide' })).toBe('1-2-bob-3-4-1-t=dress');
  });

  it('new-field keys are safe Firestore document ids', () => {
    const k = appearanceKey({ ...a, hairStyle: 'twintail', topStyle: 'blazer', bottomStyle: 'longskirt', eyes: 'sparkle', blush: true });
    expect(k).not.toContain('/');
    expect(k).not.toMatch(/^__.*__$/);
  });

  it('normalizes invalid values the same way rendering does', () => {
    expect(appearanceKey({ ...a, skin: 99 })).toBe(appearanceKey({ ...a, skin: 0 }));
  });
});
