import { describe, expect, it } from 'vitest';
import { CAFE_BUFF_CAP, CAFE_BUFF_MAX_MIN, MENU, activeCafeBuff, cafeBuffAt, isMenuId, orderBuff } from './cafeMenu';
import { DECOS, DRINKS, decoPrice, isDecoId, normalizeDesk } from './desk';
import { NAME_COLORS, TAG_FRAMES, TAG_ITEMS, TITLES, normalizeTag, tagItem, tagStyle } from './nameTag';
import { APPEARANCE_CHANGE_COST, DEFAULT_APPEARANCE, sameAppearance } from './avatar';
import { applyStudy, emptyProgress, xpMultiplier } from './progression';

const MIN = 60_000;

describe('cafe menu', () => {
  it('has 6 items with sane prices and buffs', () => {
    expect(MENU).toHaveLength(6);
    expect(new Set(MENU.map((m) => m.id)).size).toBe(6);
    for (const m of MENU) {
      expect(m.price).toBeGreaterThanOrEqual(10);
      expect(m.price).toBeLessThanOrEqual(50);
      expect(m.buff).toBeGreaterThan(0);
      expect(m.buff).toBeLessThanOrEqual(CAFE_BUFF_CAP);
      expect(m.min).toBeGreaterThanOrEqual(20);
      if (m.drink) expect(DRINKS.some((d) => d.id === m.drink)).toBe(true);
    }
    expect(isMenuId('latte')).toBe(true);
    expect(isMenuId('toString')).toBe(false);
  });

  it('buff is active only until the end time', () => {
    const b = { itemId: 'latte', until: 1000 * MIN };
    expect(cafeBuffAt(b, 999 * MIN)).toBe(0.05);
    expect(cafeBuffAt(b, 1000 * MIN)).toBe(0);
    expect(cafeBuffAt(null, 0)).toBe(0);
    expect(cafeBuffAt({ itemId: 'nope', until: Infinity }, 0)).toBe(0);
    expect(cafeBuffAt({ itemId: 'latte', until: '9999' }, 0)).toBe(0);
    expect(activeCafeBuff(b, 0)).toEqual(b);
  });

  it('same item extends (capped), different item replaces', () => {
    const now = 1_000 * MIN;
    const first = orderBuff(null, 'latte', now);
    expect(first).toEqual({ itemId: 'latte', until: now + 30 * MIN });
    // 10분 뒤 같은 메뉴: 남은 20분 + 30분
    expect(orderBuff(first, 'latte', now + 10 * MIN)).toEqual({ itemId: 'latte', until: now + 60 * MIN });
    // 여러 번 연장해도 지금부터 최대 120분
    let b = first;
    for (let i = 0; i < 10; i++) b = orderBuff(b, 'latte', now);
    expect(b.until).toBe(now + CAFE_BUFF_MAX_MIN * MIN);
    // 다른 메뉴는 교체
    expect(orderBuff(b, 'cheesecake', now)).toEqual({ itemId: 'cheesecake', until: now + 40 * MIN });
    // 끝난 효과에 같은 메뉴는 새로 시작
    expect(orderBuff(first, 'latte', now + 60 * MIN)).toEqual({ itemId: 'latte', until: now + 90 * MIN });
  });

  it('adds to the xp multiplier with its own cap', () => {
    expect(xpMultiplier({ focusStat: 0, groupSize: 1, cafeBuff: 0.05 })).toBeCloseTo(1.05);
    expect(xpMultiplier({ focusStat: 0, groupSize: 1, itemBuff: 0.5, cafeBuff: 0.5 })).toBeCloseTo(1 + 0.2 + CAFE_BUFF_CAP);
    expect(xpMultiplier({ focusStat: 0, groupSize: 3, cafeBuff: 0.08 })).toBeCloseTo(1.08 * 1.2);
    const { gain } = applyStudy(emptyProgress(), { creditSec: 600, category: 'dev', dateKey: '20261224', bonuses: { focusStat: 0, groupSize: 1, cafeBuff: 0.05 } });
    expect(gain.xp).toBeCloseTo(10.5);
  });
});

describe('desk decor', () => {
  it('has 8 unique decor items priced 50~300', () => {
    expect(DECOS).toHaveLength(8);
    expect(new Set(DECOS.map((d) => d.id)).size).toBe(8);
    for (const d of DECOS) {
      expect(d.price).toBeGreaterThanOrEqual(50);
      expect(d.price).toBeLessThanOrEqual(300);
    }
    expect(decoPrice('monitor')).toBe(300);
    expect(isDecoId('lamp')).toBe(true);
    expect(isDecoId('latte')).toBe(false);
  });

  it('keeps valid deco/treat and drops unknown ones', () => {
    expect(normalizeDesk({ laptop: 'mint', drink: 'latte', deco: 'lamp', treat: 'cheesecake' })).toEqual({ laptop: 'mint', drink: 'latte', deco: 'lamp', treat: 'cheesecake' });
    const d = normalizeDesk({ laptop: 'mint', drink: 'latte', deco: 'sofa', treat: 'pizza' });
    expect('deco' in d || 'treat' in d).toBe(false);
  });
});

describe('name tag', () => {
  it('has unique ids and price tables', () => {
    expect(new Set(TAG_ITEMS.map((t) => t.id)).size).toBe(TAG_ITEMS.length);
    expect(NAME_COLORS.length).toBeGreaterThanOrEqual(6);
    expect(NAME_COLORS.every((c) => c.price === 100 && /^#[0-9a-f]{6}$/.test(c.color))).toBe(true);
    expect(TAG_FRAMES.length).toBeGreaterThanOrEqual(3);
    expect(TAG_FRAMES.every((f) => f.price === 200)).toBe(true);
    expect(TITLES.every((t) => t.price >= 150 && t.price <= 500 && t.label.length <= 8)).toBe(true);
    expect(tagItem('t_focusgod')?.label).toBe('집중의 신');
    expect(tagItem('toString')).toBe(null);
  });

  it('normalizes by kind and ownership', () => {
    expect(normalizeTag({ color: 'c_mint', frame: 't_regular', title: 't_regular' })).toEqual({ color: 'c_mint', title: 't_regular' });
    expect(normalizeTag({ color: 'c_mint', title: 't_regular' }, ['t_regular'])).toEqual({ title: 't_regular' });
    expect(normalizeTag(null)).toEqual({});
    const s = tagStyle({ color: 'c_sky', frame: 'f_gold', title: 't_allnight' });
    expect(s.color).toBe('#9fd4ff');
    expect(s.frame?.line).toBe('#f0c83a');
    expect(s.title).toBe('밤샘 장인');
    expect(tagStyle(undefined)).toEqual({ color: null, frame: null, title: null });
  });
});

describe('appearance change', () => {
  it('costs coins only when something changes', () => {
    expect(APPEARANCE_CHANGE_COST).toBe(20);
    expect(sameAppearance(DEFAULT_APPEARANCE, { ...DEFAULT_APPEARANCE })).toBe(true);
    expect(sameAppearance(DEFAULT_APPEARANCE, { ...DEFAULT_APPEARANCE, hair: (DEFAULT_APPEARANCE.hair + 1) % 8 })).toBe(false);
  });
});
