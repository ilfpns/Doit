import { create } from 'zustand';
import type { CatGoodsDoc, ClassFundDoc } from '@doit/shared';

/** 반 공동 기금 (classFunds 네 반 전부: 광장 간판도 보여야 해서) */
export const useFundStore = create<{ funds: Partial<Record<string, ClassFundDoc>> }>(() => ({ funds: {} }));

/** 지금 방 고양이들의 용품·팬 점수 (고양이 id → 문서) */
export const useCatGoodsStore = create<{ room: string | null; goods: Partial<Record<string, CatGoodsDoc>> }>(() => ({ room: null, goods: {} }));
