import { FieldValue } from 'firebase-admin/firestore';
import { FUND_MAX, FUND_MIN, isCafeId, isFundAmount, newlyUnlocked } from '@doit/shared';
import { callable, db, HttpsError } from './util';

/**
 * 반 공동 기금 classFunds/{반 id}: { fund, donors: { uid: { name, total } } }.
 * 내 반(users.classId)에만 넣을 수 있다. 장식은 기금이 값에 닿으면 저절로 열린다 (shared/fund.ts, 누적 문턱)
 */
export const donateFund = callable<'donateFund'>(async (data, uid) => {
  const amount = data.amount;
  if (!isFundAmount(amount)) throw new HttpsError('invalid-argument', `${FUND_MIN}~${FUND_MAX}코인 사이로 넣어 주세요.`);
  const userRef = db().doc(`users/${uid}`);
  return db().runTransaction(async (tx) => {
    const user = await tx.get(userRef);
    if (!user.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어 주세요.');
    const classId = user.get('classId') as unknown;
    if (!isCafeId(classId)) throw new HttpsError('failed-precondition', '반이 정해진 뒤에 기금을 낼 수 있어요.');
    const coins = (user.get('coins') as number | undefined) ?? 0;
    if (coins < amount) throw new HttpsError('failed-precondition', `코인이 부족해요 (${amount}코인 필요)`);
    const fundRef = db().doc(`classFunds/${classId}`);
    const fundSnap = await tx.get(fundRef);
    const before = (fundSnap.get('fund') as number | undefined) ?? 0;
    const mine = (fundSnap.get(`donors.${uid}.total`) as number | undefined) ?? 0;
    const after = before + amount;
    const name = String(user.get('name') ?? '친구').slice(0, 12);
    tx.update(userRef, { coins: FieldValue.increment(-amount) });
    tx.set(fundRef, { fund: after, donors: { [uid]: { name, total: mine + amount } }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { fund: after, unlocked: newlyUnlocked(before, after) };
  });
});
