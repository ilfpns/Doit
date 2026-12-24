import { FieldValue } from 'firebase-admin/firestore';
import { MENU_BY_ID, decoPrice, isDecoId, isMenuId, normalizeTag, orderBuff, tagItem } from '@doit/shared';
import { callable, db, HttpsError } from './util';

/*
 * 코인 쓰는 곳: 카페 메뉴(XP 보너스), 책상 꾸미기 소품, 이름표 꾸미기.
 * 코인은 서버만 바꾼다. 모두 트랜잭션 안에서 잔액을 읽고 깎는다 (동시에 두 번 눌러도 한 번만).
 */

const userRef = (uid: string) => db().doc(`users/${uid}`);
const short = (price: number) => new HttpsError('failed-precondition', `코인이 부족해요 (${price}코인 필요)`);
const NO_PROFILE = '프로필을 먼저 만들어 주세요.';

/** 카페 메뉴 주문: 코인을 내고 XP 보너스를 받는다 (cafeBuff). 같은 메뉴는 연장, 다른 메뉴는 교체 */
export const orderMenu = callable<'orderMenu'>(async (data, uid) => {
  if (!isMenuId(data.itemId)) throw new HttpsError('invalid-argument', '없는 메뉴예요.');
  const item = MENU_BY_ID[data.itemId]!;
  const ref = userRef(uid);
  return db().runTransaction(async (tx) => {
    const user = await tx.get(ref);
    if (!user.exists) throw new HttpsError('failed-precondition', NO_PROFILE);
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (coins < item.price) throw short(item.price);
    const buff = orderBuff(user.get('cafeBuff'), item.id, Date.now());
    tx.update(ref, { coins: coins - item.price, cafeBuff: buff });
    return { until: buff.until };
  });
});

/** 책상 꾸미기 소품 사기 (한 번만). 놓는 건 setDesk */
export const buyDeco = callable<'buyDeco'>(async (data, uid) => {
  if (!isDecoId(data.decoId)) throw new HttpsError('invalid-argument', '없는 소품이에요.');
  const price = decoPrice(data.decoId);
  const ref = userRef(uid);
  await db().runTransaction(async (tx) => {
    const user = await tx.get(ref);
    if (!user.exists) throw new HttpsError('failed-precondition', NO_PROFILE);
    const owned = (user.get('deskOwned') as string[] | undefined) ?? [];
    if (owned.includes(data.decoId)) throw new HttpsError('already-exists', '이미 가지고 있어요.');
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (coins < price) throw short(price);
    tx.update(ref, { coins: coins - price, deskOwned: FieldValue.arrayUnion(data.decoId) });
  });
  return { ok: true };
});

/** 이름 색·테두리·칭호 사기 (한 번만). 고르는 건 setTag */
export const buyTag = callable<'buyTag'>(async (data, uid) => {
  const item = tagItem(data.id);
  if (!item) throw new HttpsError('invalid-argument', '없는 꾸미기예요.');
  const ref = userRef(uid);
  await db().runTransaction(async (tx) => {
    const user = await tx.get(ref);
    if (!user.exists) throw new HttpsError('failed-precondition', NO_PROFILE);
    const owned = (user.get('tagOwned') as string[] | undefined) ?? [];
    if (owned.includes(item.id)) throw new HttpsError('already-exists', '이미 가지고 있어요.');
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (coins < item.price) throw short(item.price);
    tx.update(ref, { coins: coins - item.price, tagOwned: FieldValue.arrayUnion(item.id) });
  });
  return { ok: true };
});

/** 이름표 고르기. 산 것만 (모르는 id·종류가 다른 id·안 산 것은 거부) */
export const setTag = callable<'setTag'>(async (data, uid) => {
  const want = { color: data.color ?? null, frame: data.frame ?? null, title: data.title ?? null };
  const ref = userRef(uid);
  await db().runTransaction(async (tx) => {
    const user = await tx.get(ref);
    if (!user.exists) throw new HttpsError('failed-precondition', NO_PROFILE);
    const owned = (user.get('tagOwned') as string[] | undefined) ?? [];
    for (const kind of ['color', 'frame', 'title'] as const) {
      const id = want[kind];
      if (id === null) continue;
      const t = tagItem(id);
      if (!t || t.kind !== kind) throw new HttpsError('invalid-argument', '꾸미기 종류가 올바르지 않아요.');
      if (!owned.includes(id)) throw new HttpsError('failed-precondition', '가지고 있지 않은 꾸미기예요.');
    }
    tx.update(ref, { tag: normalizeTag(want, owned) });
  });
  return { ok: true };
});
