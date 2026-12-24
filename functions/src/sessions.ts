import { FieldValue, Timestamp, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  CATEGORIES,
  TASK_TITLE_MAX,
  STALE_SESSION_SEC,
  advanceRun,
  applyStudy,
  cafeBuffAt,
  itemBuff,
  type Equipped,
  computeCredit,
  totalStat,
  type Progress,
  type WorkRun,
  dateKeyKST,
  timelineSlots,
  isFocusCheckDue,
  randomFocusDelaySec,
  type HeartbeatRes,
  type SessionStatus,
  type Category,
} from '@doit/shared';
import { callable, db, HttpsError, requireString } from './util';

interface SessionDoc {
  uid: string;
  classId: string;
  category: Category;
  title: string;
  status: SessionStatus;
  startedAt: Timestamp;
  lastBeat: Timestamp;
  validSec: number;
  xpGained: number;
  coinsGained: number;
  levelUps: number;
}

const PAUSED_EXPIRE_SEC = 3 * 3600;

const sessionRef = (id: string) => db().doc(`sessions/${id}`) as DocumentReference<SessionDoc>;
// 집중 체크 시각은 클라이언트가 못 읽는 별도 문서에 둔다 (미리 알고 자동 클릭하는 걸 막기 위해).
const secretRef = (id: string) => db().doc(`sessionSecrets/${id}`);
const dailyRef = (uid: string, dateKey: string) => db().doc(`dailyStats/${uid}_${dateKey}`);

/** 같은 반에서 지금 공부 중인 인원 (최근 heartbeat 기준, 나 포함). count() 집계라 문서 수만큼 읽지 않는다. */
async function studyingCount(classId: string, nowMs: number): Promise<number> {
  const agg = await db()
    .collection('sessions')
    .where('classId', '==', classId)
    .where('status', '==', 'active')
    .where('lastBeat', '>=', Timestamp.fromMillis(nowMs - 150_000))
    .count()
    .get();
  return agg.data().count;
}

const nextFocusCheck = (nowMs: number) => Timestamp.fromMillis(nowMs + randomFocusDelaySec() * 1000);

/**
 * 세션을 읽고 마지막 heartbeat 이후 인정 시간을 계산한다 (트랜잭션의 읽기 단계).
 * 쓰기는 반환된 commit()으로 한다. Firestore 트랜잭션은 모든 읽기가 쓰기보다 먼저여야 해서 둘을 나눴다.
 */
async function settle(tx: Transaction, id: string, uid: string, nowMs: number, groupSize = 1) {
  const ref = sessionRef(id);
  const snap = await tx.get(ref);
  const s = snap.data();
  if (!s || s.uid !== uid) throw new HttpsError('not-found', '세션을 찾을 수 없어요.');

  const userRef = db().doc(`users/${uid}`);
  const progress = (await tx.get(userRef)).data() as Progress & { equipped?: Equipped; run?: WorkRun; cafeBuff?: unknown };
  const dateKey = dateKeyKST(nowMs);
  const daily = await tx.get(dailyRef(uid, dateKey));
  const dailyUsedSec = (daily.get('totalSec') as number | undefined) ?? 0;

  let creditSec = 0;
  let focusMissed = false;
  let focusCheckAtMs = Infinity;
  if (s.status === 'active') {
    const secret = await tx.get(secretRef(id));
    focusCheckAtMs = (secret.get('focusCheckAt') as Timestamp).toMillis();
    ({ creditSec, focusMissed } = computeCredit({
      lastBeatMs: s.lastBeat.toMillis(),
      nowMs,
      focusCheckAtMs,
      dailyUsedSec,
    }));
  }

  const { next, gain } = applyStudy(progress, {
    creditSec,
    category: s.category,
    dateKey,
    // 카페 메뉴 보너스는 지금 효과 중일 때만 (orderMenu)
    bonuses: { focusStat: totalStat('focus', progress), groupSize, itemBuff: itemBuff(progress.equipped), cafeBuff: cafeBuffAt(progress.cafeBuff, nowMs) },
  });

  // 연속 3시간마다 스탯 포인트 1 (쉬는 시간 30분까지는 연속으로 침)
  const run = advanceRun(progress.run, nowMs, creditSec);

  const status: SessionStatus = focusMissed ? 'paused' : s.status;
  const result = {
    session: s,
    status,
    validSec: s.validSec + creditSec,
    todaySec: dailyUsedSec + creditSec,
    focusCheckDue: status === 'active' && isFocusCheckDue(nowMs, focusCheckAtMs),
    xpGained: (s.xpGained ?? 0) + gain.xp,
    coinsGained: (s.coinsGained ?? 0) + gain.coins,
    levelUps: (s.levelUps ?? 0) + gain.levelUps,
    runPoints: run.points,
  };

  function commit(extra: Partial<Record<keyof SessionDoc | 'pauseReason' | 'endedAt', unknown>> = {}) {
    if (s!.status === 'active') {
      tx.update(ref, {
        validSec: FieldValue.increment(creditSec),
        xpGained: FieldValue.increment(gain.xp),
        coinsGained: FieldValue.increment(gain.coins),
        levelUps: FieldValue.increment(gain.levelUps),
        lastBeat: Timestamp.fromMillis(nowMs),
        ...(focusMissed ? { status: 'paused', pauseReason: 'focus_missed' } : {}),
        ...extra,
      });
    } else if (Object.keys(extra).length) {
      tx.update(ref, extra);
    }
    if (creditSec > 0) {
      tx.update(userRef, {
        xp: next.xp,
        level: next.level,
        coins: next.coins,
        freePoints: next.freePoints + run.points,
        run: run.run,
        statXp: next.statXp,
        streak: next.streak,
        lastStudyDate: next.lastStudyDate,
      });
      tx.set(
        dailyRef(uid, dateKey),
        {
          uid,
          classId: s!.classId,
          date: dateKey,
          totalSec: FieldValue.increment(creditSec),
          byCategory: { [s!.category]: FieldValue.increment(creditSec) },
          // 하루 24시간 타임라인 (10분 칸별 인정 초)
          timeline: Object.fromEntries(Object.entries(timelineSlots(nowMs, creditSec)).map(([k, v]) => [k, FieldValue.increment(v)])),
        },
        { merge: true },
      );
    }
  }

  return { result, commit };
}

const toRes = (r: { status: SessionStatus; validSec: number; todaySec: number; focusCheckDue: boolean }): HeartbeatRes => ({
  status: r.status,
  validSec: r.validSec,
  todaySec: r.todaySec,
  focusCheckDue: r.focusCheckDue,
});

const toSummary = (r: { validSec: number; xpGained: number; coinsGained: number; levelUps: number }) => ({
  validSec: r.validSec,
  xpGained: Math.floor(r.xpGained),
  coinsGained: Math.floor(r.coinsGained),
  levelUps: r.levelUps,
});

export const startSession = callable<'startSession'>(async (data, uid) => {
  if (!(data.category in CATEGORIES)) throw new HttpsError('invalid-argument', '작업 종류가 올바르지 않아요.');
  const title = requireString(data.title, '작업 이름', 1, TASK_TITLE_MAX);
  const nowMs = Date.now();
  const newRef = db().collection('sessions').doc();

  await db().runTransaction(async (tx) => {
    const userRef = db().doc(`users/${uid}`);
    const user = await tx.get(userRef);
    const classId = user.get('classId') as string | null;
    if (!classId) throw new HttpsError('failed-precondition', '반에 먼저 들어가주세요.');

    // 이전 세션이 열려 있으면 정산하고 닫는다.
    const prevId = user.get('activeSessionId') as string | null;
    const prev = prevId ? await settle(tx, prevId, uid, nowMs) : null;
    prev?.commit({ status: 'done', endedAt: Timestamp.fromMillis(nowMs) });

    const now = Timestamp.fromMillis(nowMs);
    tx.create(newRef, {
      uid,
      classId,
      category: data.category,
      title,
      status: 'active',
      startedAt: now,
      lastBeat: now,
      validSec: 0,
      xpGained: 0,
      coinsGained: 0,
      levelUps: 0,
    } satisfies SessionDoc);
    tx.create(secretRef(newRef.id), { focusCheckAt: nextFocusCheck(nowMs) });
    tx.update(userRef, { activeSessionId: newRef.id });
  });
  return { sessionId: newRef.id };
});

export const heartbeat = callable<'heartbeat'>(async (data, uid) => {
  const nowMs = Date.now();
  const sess = (await sessionRef(data.sessionId).get()).data();
  const groupSize = sess && sess.status === 'active' ? await studyingCount(sess.classId, nowMs) : 1;
  return db().runTransaction(async (tx) => {
    const { result, commit } = await settle(tx, data.sessionId, uid, nowMs, groupSize);
    commit();
    return toRes(result);
  });
});

export const pauseSession = callable<'pauseSession'>(async (data, uid) => pauseFor(data.sessionId, uid));

async function pauseFor(sessionId: string, uid: string) {
  const reason = 'user';
  return db().runTransaction(async (tx) => {
    const { result, commit } = await settle(tx, sessionId, uid, Date.now());
    if (result.status === 'done') throw new HttpsError('failed-precondition', '이미 끝난 세션이에요.');
    if (result.status === 'active') {
      commit({ status: 'paused', pauseReason: reason });
      return toRes({ ...result, status: 'paused', focusCheckDue: false });
    }
    commit();
    return toRes(result);
  });
}

/**
 * 탭을 닫을 때 브라우저가 보내는 마지막 요청(sendBeacon)으로 작업을 멈춘다.
 * sendBeacon 은 헤더를 못 붙여서 로그인 토큰을 본문에 담아 오고, 여기서 직접 확인한다.
 */
export const pauseOnLeave = onRequest({ cors: true, maxInstances: 2 }, async (req, res) => {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : JSON.parse(req.rawBody?.toString() || '{}');
    const { token, sessionId } = body as { token?: string; sessionId?: string };
    if (typeof token !== 'string' || typeof sessionId !== 'string') {
      res.status(400).end();
      return;
    }
    const { uid } = await getAuth().verifyIdToken(token);
    await pauseFor(sessionId, uid).catch(() => null);
    res.status(204).end();
  } catch {
    res.status(401).end();
  }
});

export const resumeSession = callable<'resumeSession'>(async (data, uid) => {
  const nowMs = Date.now();
  await db().runTransaction(async (tx) => {
    const ref = sessionRef(data.sessionId);
    const s = (await tx.get(ref)).data();
    if (!s || s.uid !== uid) throw new HttpsError('not-found', '세션을 찾을 수 없어요.');
    if (s.status !== 'paused') throw new HttpsError('failed-precondition', '일시정지 상태가 아니에요.');
    // 쉬는 동안의 시간은 인정하지 않도록 lastBeat를 지금으로 당긴다.
    tx.update(ref, { status: 'active', pauseReason: FieldValue.delete(), lastBeat: Timestamp.fromMillis(nowMs) });
    tx.set(secretRef(data.sessionId), { focusCheckAt: nextFocusCheck(nowMs) });
  });
  return { ok: true };
});

export const confirmFocus = callable<'confirmFocus'>(async (data, uid) => {
  const nowMs = Date.now();
  await db().runTransaction(async (tx) => {
    const s = (await tx.get(sessionRef(data.sessionId))).data();
    if (!s || s.uid !== uid) throw new HttpsError('not-found', '세션을 찾을 수 없어요.');
    const secret = await tx.get(secretRef(data.sessionId));
    const focusCheckAtMs = (secret.get('focusCheckAt') as Timestamp).toMillis();
    if (s.status !== 'active' || !isFocusCheckDue(nowMs, focusCheckAtMs)) {
      throw new HttpsError('failed-precondition', '지금은 집중 체크 시간이 아니에요.');
    }
    tx.set(secretRef(data.sessionId), { focusCheckAt: nextFocusCheck(nowMs) });
  });
  return { ok: true };
});

export const endSession = callable<'endSession'>(async (data, uid) => {
  const nowMs = Date.now();
  return db().runTransaction(async (tx) => {
    const { result, commit } = await settle(tx, data.sessionId, uid, nowMs);
    if (result.session.status === 'done') return toSummary(result.session);
    commit({ status: 'done', endedAt: Timestamp.fromMillis(nowMs) });
    tx.update(db().doc(`users/${uid}`), { activeSessionId: null });
    return toSummary(result);
  });
});

/** 브라우저를 그냥 닫아서 열려 있는 세션을 정리한다. 추가 시간은 인정하지 않는다. */
export const closeStaleSessions = onSchedule({ schedule: 'every 10 minutes', timeZone: 'Asia/Seoul' }, async () => {
  const nowMs = Date.now();
  const targets = [
    { status: 'active', olderThanSec: STALE_SESSION_SEC },
    { status: 'paused', olderThanSec: PAUSED_EXPIRE_SEC },
  ];
  let closed = 0;
  for (const t of targets) {
    const snap = await db()
      .collection('sessions')
      .where('status', '==', t.status)
      .where('lastBeat', '<', Timestamp.fromMillis(nowMs - t.olderThanSec * 1000))
      .limit(200)
      .get();
    const batch = db().batch();
    for (const doc of snap.docs) {
      batch.update(doc.ref, { status: 'done', endedAt: Timestamp.fromMillis(nowMs), closedBy: 'stale' });
      batch.update(db().doc(`users/${doc.get('uid')}`), { activeSessionId: null });
      closed++;
    }
    await batch.commit();
  }
  if (closed) logger.info(`closed ${closed} stale sessions`);
});
