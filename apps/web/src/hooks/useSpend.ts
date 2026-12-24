import { useEffect } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { CAT_IDS, catGoodsDocId, isCafeId, type CatGoodsDoc, type ClassFundDoc } from '@doit/shared';
import { db } from '../firebase/client';
import { useAuthStore } from '../stores/auth';
import { useCatGoodsStore, useFundStore } from '../stores/spend';
import { useRoomId } from './usePresence';

/** 네 반 공동 기금을 받는다 (문서 4개, 기부할 때만 바뀐다) */
export function useClassFunds() {
  const uid = useAuthStore((s) => s.uid);
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      collection(db, 'classFunds'),
      (snap) => {
        const funds: Record<string, ClassFundDoc> = {};
        snap.forEach((d) => {
          funds[d.id] = d.data() as ClassFundDoc;
        });
        useFundStore.setState({ funds });
      },
      () => {},
    );
  }, [uid]);
}

/** 지금 반 카페 고양이 셋의 용품·팬 점수 (광장엔 고양이가 없어 받지 않는다) */
export function useCatGoods() {
  const uid = useAuthStore((s) => s.uid);
  const room = useRoomId();
  useEffect(() => {
    useCatGoodsStore.setState({ room: isCafeId(room) ? room : null, goods: {} });
    if (!uid || !isCafeId(room)) return;
    const offs = CAT_IDS.map((id) =>
      onSnapshot(
        doc(db, 'catGoods', catGoodsDocId(room, id)),
        (s) => {
          if (useCatGoodsStore.getState().room !== room) return;
          useCatGoodsStore.setState((st) => ({ goods: { ...st.goods, [id]: (s.data() as CatGoodsDoc | undefined) ?? {} } }));
        },
        () => {},
      ),
    );
    return () => offs.forEach((o) => o());
  }, [uid, room]);
}
