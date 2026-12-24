import { FieldValue, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import {
  CHURU_COOLDOWN_MS,
  CHURU_COST,
  CHURU_REACT_MS,
  FAN_POINTS,
  OUTFITS,
  catGoodsDocId,
  catGoodsPrice,
  isCafeId,
  isCatId,
} from '@doit/shared';
import { isAdmin } from './classes';
import { callable, db, HttpsError, rtdb } from './util';

/**
 * 고양이 용품 catGoods/{방}_{고양이}: { cushion, outfit, fans: { uid: 점수 }, fanNames }.
 * 고양이는 반 카페(1·2층)에만 있으니 방은 반 id. 그 반 사람과 어드민(둘러보는 중)만 살 수 있다.
 */

async function requireCatRoom(room: unknown, catId: unknown, uid: string) {
  if (!isCafeId(room)) throw new HttpsError('invalid-argument', '고양이가 있는 곳이 아니에요.');
  if (!isCatId(catId)) throw new HttpsError('invalid-argument', '없는 고양이예요.');
  const user = await db().doc(`users/${uid}`).get();
  if (!user.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어 주세요.');
  if (user.get('classId') !== room && !(await isAdmin(uid))) throw new HttpsError('permission-denied', '우리 반 카페 고양이만 챙겨 줄 수 있어요.');
  return { room, catId, name: String(user.get('name') ?? '친구').slice(0, 12) };
}

/** 코인 빼고 팬 점수 더하기 (같은 트랜잭션) */
function charge(tx: Transaction, uid: string, coins: number, cost: number, goodsRef: DocumentReference, points: number, name: string, extra: Record<string, unknown> = {}) {
  if (coins < cost) throw new HttpsError('failed-precondition', `코인이 부족해요 (${cost}코인 필요)`);
  tx.update(db().doc(`users/${uid}`), { coins: FieldValue.increment(-cost) });
  tx.set(goodsRef, { ...extra, fans: { [uid]: FieldValue.increment(points) }, fanNames: { [uid]: name } }, { merge: true });
}

interface Lock {
  uid?: string;
  kind?: string;
  at?: number;
  until?: number;
  paidAt?: number;
}

/**
 * 츄르: 클라이언트가 먼저 잠금(rooms/{방}/interact/{고양이}, kind 'treat')을 잡고 부른다.
 * 1) 잠금이 아직 내 것인지 확인 → 2) 코인 받기 → 3) 잠금에 paidAt (다 같이 먹는 모습은 이때부터).
 * 3) 에서 그사이 잠금을 잃었으면 돌려준다. 잠금을 못 잡았으면 애초에 부르지 않으니 돈을 안 받는다
 */
export const payChuru = callable<'payChuru'>(async (data, uid) => {
  const { room, catId, name } = await requireCatRoom(data.room, data.catId, uid);
  if (typeof data.at !== 'number') throw new HttpsError('invalid-argument', '잠금을 확인할 수 없어요.');
  const lockRef = rtdb().ref(`rooms/${room}/interact/${catId}`);
  const mine = (l: Lock | null) => !!l && l.uid === uid && l.kind === 'treat' && l.at === data.at && !l.paidAt;
  const lock = (await lockRef.get()).val() as Lock | null;
  if (!mine(lock) || (lock!.until ?? 0) < Date.now()) throw new HttpsError('failed-precondition', '츄르를 줄 수 없어요. 다시 해 주세요.');

  const userRef = db().doc(`users/${uid}`);
  const goodsRef = db().doc(`catGoods/${catGoodsDocId(room, catId)}`);
  await db().runTransaction(async (tx) => {
    const coins = ((await tx.get(userRef)).get('coins') as number | undefined) ?? 0;
    charge(tx, uid, coins, CHURU_COST, goodsRef, FAN_POINTS.churu, name);
  });

  const paidAt = Date.now();
  let ok = false;
  try {
    const res = await lockRef.transaction((cur: Lock | null) => {
      // 처음엔 서버 값을 모르고 null 로 불린다: 그대로 두면 진짜 값으로 다시 불린다
      if (!cur) return cur;
      if (!mine(cur)) return; // 잃었다: 취소
      return { ...cur, paidAt, busy: paidAt + CHURU_REACT_MS, until: paidAt + CHURU_COOLDOWN_MS };
    });
    const v = res.snapshot.val() as Lock | null;
    ok = res.committed && v?.paidAt === paidAt && v.uid === uid;
  } catch (e) {
    logger.warn('churu lock failed', e);
  }
  if (!ok) {
    await db()
      .batch()
      .update(userRef, { coins: FieldValue.increment(CHURU_COST) })
      .set(goodsRef, { fans: { [uid]: FieldValue.increment(-FAN_POINTS.churu) } }, { merge: true })
      .commit()
      .catch((err) => logger.error('churu refund failed', uid, err));
    throw new HttpsError('aborted', '그사이 다른 사람이 먼저 했어요. 코인은 돌려 드렸어요.');
  }
  return { ok: true };
});

export const buyCatGoods = callable<'buyCatGoods'>(async (data, uid) => {
  const { room, catId, name } = await requireCatRoom(data.room, data.catId, uid);
  const price = catGoodsPrice(data.item);
  if (price === null) throw new HttpsError('invalid-argument', '없는 물건이에요.');
  const item = data.item;
  const userRef = db().doc(`users/${uid}`);
  const goodsRef = db().doc(`catGoods/${catGoodsDocId(room, catId)}`);
  await db().runTransaction(async (tx) => {
    const [user, goods] = await Promise.all([tx.get(userRef), tx.get(goodsRef)]);
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (item === 'cushion') {
      if (goods.get('cushion') === true) throw new HttpsError('already-exists', '이미 방석이 있어요.');
      charge(tx, uid, coins, price, goodsRef, FAN_POINTS.cushion, name, { cushion: true });
    } else {
      if (goods.get('outfit') === item) throw new HttpsError('already-exists', `이미 ${OUTFITS.find((o) => o.id === item)!.name}을(를) 하고 있어요.`);
      charge(tx, uid, coins, price, goodsRef, FAN_POINTS.outfit, name, { outfit: item });
    }
  });
  return { ok: true };
});
