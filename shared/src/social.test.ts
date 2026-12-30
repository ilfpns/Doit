import { describe, expect, it } from 'vitest';
import {
  CAT_IDS,
  CLASS_UPGRADES,
  CUSHION_COST,
  FIREWORKS,
  FUND_MAX,
  FUND_MIN,
  OUTFITS,
  OUTFIT_COST,
  catGoodsPrice,
  isFireworkKind,
  isFundAmount,
  newlyUnlocked,
  nextUpgrade,
  topDonors,
  topFans,
  unlockedUpgrades,
} from './index';

describe('반 공동 기금', () => {
  it('장식은 값이 낮은 순이고 값이 겹치지 않는다', () => {
    const costs = CLASS_UPGRADES.map((u) => u.cost);
    expect([...costs].sort((a, b) => a - b)).toEqual(costs);
    expect(new Set(costs).size).toBe(costs.length);
    expect(new Set(CLASS_UPGRADES.map((u) => u.id)).size).toBe(CLASS_UPGRADES.length);
    expect(CLASS_UPGRADES.length).toBeGreaterThanOrEqual(5);
  });

  it('누적 문턱: 기금이 값에 닿으면 열린다', () => {
    expect(unlockedUpgrades(0)).toEqual([]);
    expect(unlockedUpgrades(179)).toEqual([]);
    expect(unlockedUpgrades(180)).toEqual(['plants']);
    expect(unlockedUpgrades(600)).toEqual(['plants', 'rug', 'catTower']);
    expect(unlockedUpgrades(99_999)).toHaveLength(CLASS_UPGRADES.length);
  });

  it('다음 목표와 남은 코인', () => {
    expect(nextUpgrade(0)).toMatchObject({ upgrade: { id: 'plants' }, prev: 0, left: 180 });
    expect(nextUpgrade(270)).toMatchObject({ upgrade: { id: 'rug' }, prev: 180, left: 30 });
    expect(nextUpgrade(1200)).toMatchObject({ upgrade: { id: 'garland' }, prev: 1200, left: 400 });
    expect(nextUpgrade(99_999)).toBeNull();
  });

  it('이번 기부로 새로 열린 것만', () => {
    expect(newlyUnlocked(170, 190)).toEqual(['plants']);
    expect(newlyUnlocked(180, 190)).toEqual([]);
    expect(newlyUnlocked(270, 750)).toEqual(['rug', 'catTower', 'stringLights']);
  });

  it('기부 금액 범위', () => {
    expect(isFundAmount(FUND_MIN)).toBe(true);
    expect(isFundAmount(FUND_MAX)).toBe(true);
    expect(isFundAmount(FUND_MIN - 1)).toBe(false);
    expect(isFundAmount(FUND_MAX + 1)).toBe(false);
    expect(isFundAmount(10.5)).toBe(false);
    expect(isFundAmount('100')).toBe(false);
  });

  it('기부 순위', () => {
    const doc = { fund: 60, donors: { a: { name: '가', total: 10 }, b: { name: '나', total: 30 }, c: { name: '다', total: 20 } } };
    expect(topDonors(doc, 2).map((d) => d.uid)).toEqual(['b', 'c']);
    expect(topDonors(null)).toEqual([]);
  });
});

describe('광장 폭죽', () => {
  it('종류와 값', () => {
    expect(FIREWORKS.every((f) => f.price >= 30)).toBe(true);
    expect(isFireworkKind('gold')).toBe(true);
    expect(isFireworkKind('nuke')).toBe(false);
    expect(isFireworkKind('toString')).toBe(false);
  });
});

describe('고양이 용품', () => {
  it('값', () => {
    expect(catGoodsPrice('cushion')).toBe(CUSHION_COST);
    for (const o of OUTFITS) expect(catGoodsPrice(o.id)).toBe(OUTFIT_COST);
    expect(catGoodsPrice('churu')).toBeNull();
    expect(catGoodsPrice(undefined)).toBeNull();
    expect(CAT_IDS).toHaveLength(3);
  });

  it('1등 팬: 점수 높은 순, 같으면 uid 순 (모두의 화면에서 같게)', () => {
    const doc = { fans: { z: 5, a: 5, m: 9, zero: 0 }, fanNames: { m: '민' } };
    expect(topFans(doc).map((f) => f.uid)).toEqual(['m', 'a', 'z']);
    expect(topFans(doc)[0]!.name).toBe('민');
    expect(topFans(doc)[1]!.name).toBe('친구');
    expect(topFans({})).toEqual([]);
  });
});
