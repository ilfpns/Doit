import { FieldValue } from 'firebase-admin/firestore';
import { ServerValue } from 'firebase-admin/database';
import { logger } from 'firebase-functions/v2';
import { FIREWORK_BY_ID, FIREWORK_COOLDOWN_MS, FIREWORK_KEEP_MS, PLAZA_ROOM, isFireworkKind } from '@doit/shared';
import { callable, db, HttpsError, rtdb } from './util';

/**
 * 광장 폭죽: 코인을 받고 rooms/plaza/fireworks 에 하나 올린다 (규칙상 클라이언트는 읽기만).
 * 한 사람 10초에 한 번 (users.fireworkAt, 코인과 같은 트랜잭션). 1분 지난 기록은 쏠 때마다 몇 개씩 치운다
 */
export const launchFirework = callable<'launchFirework'>(async (data, uid) => {
  if (!isFireworkKind(data.kind)) throw new HttpsError('invalid-argument', '폭죽 종류를 골라 주세요.');
  const def = FIREWORK_BY_ID[data.kind];
  // 광장에 있는 사람만 (자리 정보가 광장 방에 있어야)
  const here = await rtdb().ref(`rooms/${PLAZA_ROOM}/presence/${uid}/name`).get();
  if (!here.exists()) throw new HttpsError('failed-precondition', '광장에서만 쏠 수 있어요.');

  const userRef = db().doc(`users/${uid}`);
  const name = await db().runTransaction(async (tx) => {
    const user = await tx.get(userRef);
    if (!user.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어 주세요.');
    const now = Date.now();
    const last = (user.get('fireworkAt') as number | undefined) ?? 0;
    if (now - last < FIREWORK_COOLDOWN_MS) throw new HttpsError('resource-exhausted', `폭죽은 ${Math.ceil((FIREWORK_COOLDOWN_MS - (now - last)) / 1000)}초 뒤에 다시 쏠 수 있어요`);
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (coins < def.price) throw new HttpsError('failed-precondition', `코인이 부족해요 (${def.price}코인 필요)`);
    tx.update(userRef, { coins: FieldValue.increment(-def.price), fireworkAt: now });
    return String(user.get('name') ?? '친구').slice(0, 12);
  });

  const list = rtdb().ref(`rooms/${PLAZA_ROOM}/fireworks`);
  try {
    await list.push({ by: uid, byName: name, kind: def.id, at: ServerValue.TIMESTAMP });
  } catch (e) {
    // 코인은 받았는데 못 올렸으면 돌려준다 (쿨타임도 풀어 준다)
    await userRef.update({ coins: FieldValue.increment(def.price), fireworkAt: 0 }).catch((err) => logger.error('refund failed', uid, err));
    logger.error('firework push failed', e);
    throw new HttpsError('internal', '폭죽을 쏘지 못했어요. 다시 해 주세요.');
  }
  // 오래된 것 치우기 (한 번에 조금씩: 쏠 때마다 불리니 쌓이지 않는다)
  try {
    const old = await list.orderByChild('at').endAt(Date.now() - FIREWORK_KEEP_MS).limitToFirst(30).get();
    const gone: Record<string, null> = {};
    old.forEach((c) => {
      gone[c.key!] = null;
    });
    if (Object.keys(gone).length) await list.update(gone);
  } catch (e) {
    logger.warn('firework prune failed', e);
  }
  return { ok: true };
});
