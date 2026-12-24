import { FieldValue, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import {
  APPEARANCE_CHANGE_COST,
  APPEARANCE_EXTRA_KEYS,
  STATS,
  appearanceKey,
  isDecoId,
  isDrinkId,
  isLaptopId,
  nicknameKey,
  normalizeAppearance,
  randomAppearance,
  sameAppearance,
  type Appearance,
} from '@doit/shared';
import { callable, db, HttpsError, requireString } from './util';

/*
 * 닉네임과 외형(기본 6가지 + 옷 종류·눈·볼터치)은 다른 사람과 겹칠 수 없다.
 * names/{nicknameKey}, looks/{appearanceKey} 문서에 { uid } 를 적어 "선점"하고,
 * 이 컬렉션들은 규칙이 없어서 서버(Admin SDK)만 읽고 쓴다.
 * 이 기능 전에 만든 계정은 선점 문서가 없으므로, 그 사람이 createProfile/updateAppearance 를
 * 부를 때 비어 있으면 대신 채워 둔다 (이미 남이 가졌으면 건너뛴다).
 */

const NAME_TAKEN = '이미 쓰는 닉네임이에요.';
const LOOK_TAKEN = '같은 외형을 쓰는 사람이 있어요. 하나라도 바꿔 주세요.';

const nameRef = (key: string) => db().doc(`names/${key}`);
const lookRef = (key: string) => db().doc(`looks/${key}`);
const claimData = (uid: string) => ({ uid, at: FieldValue.serverTimestamp() });
const ownedBy = (snap: DocumentSnapshot, uid: string) => snap.exists && snap.get('uid') === uid;
const takenByOther = (snap: DocumentSnapshot, uid: string) => snap.exists && snap.get('uid') !== uid;

/** 외형 값 검사. 범위를 벗어난 값은 보정하지 않고 거부한다. */
function requireAppearance(v: unknown): Appearance {
  if (!v || typeof v !== 'object') throw new HttpsError('invalid-argument', '외형 값이 필요해요.');
  const raw = v as Record<string, unknown>;
  const a = normalizeAppearance(raw as Partial<Appearance>);
  for (const k of Object.keys(a) as (keyof Appearance)[]) {
    // 나중에 생긴 항목(옷 종류·눈·볼터치)은 예전 클라이언트가 안 보낼 수 있다. 빠지면 기본값
    if (raw[k] === undefined && (APPEARANCE_EXTRA_KEYS as string[]).includes(k)) continue;
    if (raw[k] !== a[k]) throw new HttpsError('invalid-argument', '외형 값이 올바르지 않아요.');
  }
  return a;
}

/**
 * 외형을 바꾸는 값: 처음(저장된 외형 없음)이나 그대로면 0, 실제로 바뀌면 APPEARANCE_CHANGE_COST.
 * 코인이 모자라면 거부. 돌려준 필드를 users 문서 update 에 같이 넣는다
 */
function lookCharge(user: DocumentSnapshot, wanted: Appearance): { coins?: number } {
  const old = user.get('appearance') as Appearance | undefined;
  if (!old || sameAppearance(old, wanted)) return {};
  const coins = (user.get('coins') as number | undefined) ?? 0;
  if (coins < APPEARANCE_CHANGE_COST) throw new HttpsError('failed-precondition', `코인이 부족해요 (${APPEARANCE_CHANGE_COST}코인 필요)`);
  return { coins: coins - APPEARANCE_CHANGE_COST };
}

type Write = (tx: Transaction) => void;
const noop: Write = () => {};

/**
 * 외형 선점 계획. 트랜잭션 규칙상 읽기를 먼저 다 하고, 쓰기는 돌려준 함수로 나중에 한다.
 * wanted 가 있으면 새 외형을 선점하고(남이 가졌으면 거부) 예전 선점은 풀어 준다.
 * wanted 가 없으면 현재 외형 선점이 비어 있을 때만 채운다(예전 계정 보충).
 */
async function planLook(tx: Transaction, uid: string, current: unknown, wanted: Appearance | null): Promise<Write> {
  const oldKey = current && typeof current === 'object' ? appearanceKey(current as Partial<Appearance>) : null;
  if (!wanted) {
    if (!oldKey) return noop;
    const snap = await tx.get(lookRef(oldKey));
    return snap.exists ? noop : (t) => t.set(lookRef(oldKey), claimData(uid));
  }
  const newKey = appearanceKey(wanted);
  const newSnap = await tx.get(lookRef(newKey));
  if (takenByOther(newSnap, uid)) throw new HttpsError('already-exists', LOOK_TAKEN);
  const oldSnap = oldKey && oldKey !== newKey ? await tx.get(lookRef(oldKey)) : null;
  return (t) => {
    t.set(lookRef(newKey), claimData(uid));
    if (oldSnap && ownedBy(oldSnap, uid)) t.delete(oldSnap.ref);
  };
}

/** 예전 계정 보충: 현재 닉네임 선점이 비어 있으면 채운다. */
async function planNameBackfill(tx: Transaction, uid: string, current: unknown): Promise<Write> {
  const key = typeof current === 'string' ? nicknameKey(current) : '';
  if (!key) return noop;
  const snap = await tx.get(nameRef(key));
  return snap.exists ? noop : (t) => t.set(nameRef(key), claimData(uid));
}

/** 아무도 안 쓰는 랜덤 외형. 경우의 수가 아주 많아서 몇 번이면 찾는다. */
async function freeRandomLook(tx: Transaction): Promise<Appearance> {
  for (let i = 0; i < 20; i++) {
    const a = randomAppearance();
    if (!(await tx.get(lookRef(appearanceKey(a)))).exists) return a;
  }
  throw new HttpsError('resource-exhausted', '빈 외형을 찾지 못했어요. 외형을 직접 골라 주세요.');
}

export const createProfile = callable<'createProfile'>(async (data, uid) => {
  const name = requireString(data.name, '이름', 1, 12);
  const key = nicknameKey(name);
  if (!key) throw new HttpsError('invalid-argument', '닉네임에 보이는 글자가 있어야 해요.');
  const wanted = data.appearance ? requireAppearance(data.appearance) : null;
  const ref = db().doc(`users/${uid}`);
  // 선점 기록이 없는 예전 계정(중복 막기 전에 만든)과도 겹치지 않게 같은 이름을 직접 찾아본다
  const same = await db().collection('users').where('name', '==', name).limit(2).get();
  if (same.docs.some((d) => d.id !== uid)) throw new HttpsError('already-exists', NAME_TAKEN);
  await db().runTransaction(async (tx) => {
    // 읽기
    const snap = await tx.get(ref);
    const nameSnap = await tx.get(nameRef(key));
    if (takenByOther(nameSnap, uid)) throw new HttpsError('already-exists', NAME_TAKEN);

    if (snap.exists) {
      // 이름 바꾸기: 새 이름을 선점하고 예전 이름은 풀어 준다
      const oldKey = nicknameKey(String(snap.get('name') ?? ''));
      const oldNameSnap = oldKey && oldKey !== key ? await tx.get(nameRef(oldKey)) : null;
      const writeLook = await planLook(tx, uid, snap.get('appearance'), wanted);
      // 이름만 바꾸면 무료, 외형까지 바뀌면 코인
      const charge = wanted ? lookCharge(snap, wanted) : {};
      // 쓰기
      tx.set(nameRef(key), claimData(uid));
      if (oldNameSnap && ownedBy(oldNameSnap, uid)) tx.delete(oldNameSnap.ref);
      writeLook(tx);
      tx.update(ref, wanted ? { name, appearance: wanted, ...charge } : { name });
      return;
    }

    let appearance: Appearance;
    if (wanted) {
      if (takenByOther(await tx.get(lookRef(appearanceKey(wanted))), uid)) throw new HttpsError('already-exists', LOOK_TAKEN);
      appearance = wanted;
    } else {
      appearance = await freeRandomLook(tx);
    }
    // 쓰기
    tx.set(nameRef(key), claimData(uid));
    tx.set(lookRef(appearanceKey(appearance)), claimData(uid));
    const zeros = Object.fromEntries(STATS.map((s) => [s, 0]));
    tx.set(ref, {
      name,
      // 반은 어드민이 정해 준다. 그 전엔 광장만
      classId: null,
      activeSessionId: null,
      level: 1,
      xp: 0,
      coins: 0,
      freePoints: 0,
      stats: zeros,
      statXp: zeros,
      streak: 0,
      lastStudyDate: null,
      appearance,
      inventory: [],
      equipped: {},
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { ok: true };
});

/** 외형 바꾸기. users 문서는 서버만 쓰므로 클라이언트는 이 함수를 부른다. 실제로 바뀌면 코인을 받는다 */
export const updateAppearance = callable<'updateAppearance'>(async (data, uid) => {
  const wanted = requireAppearance(data.appearance);
  const ref = db().doc(`users/${uid}`);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어주세요.');
    const writeLook = await planLook(tx, uid, snap.get('appearance'), wanted);
    const writeName = await planNameBackfill(tx, uid, snap.get('name'));
    const charge = lookCharge(snap, wanted);
    writeLook(tx);
    writeName(tx);
    tx.update(ref, { appearance: wanted, ...charge });
  });
  return { ok: true };
});

export const allocateStat = callable<'allocateStat'>(async (data, uid) => {
  if (!STATS.includes(data.stat)) throw new HttpsError('invalid-argument', '스탯이 올바르지 않아요.');
  const points = Math.floor(data.points);
  if (!(points >= 1 && points <= 100)) throw new HttpsError('invalid-argument', '포인트 수가 올바르지 않아요.');
  const ref = db().doc(`users/${uid}`);
  await db().runTransaction(async (tx) => {
    const free = ((await tx.get(ref)).get('freePoints') as number | undefined) ?? 0;
    if (free < points) throw new HttpsError('failed-precondition', '남은 포인트가 부족해요.');
    tx.update(ref, { freePoints: free - points, [`stats.${data.stat}`]: FieldValue.increment(points) });
  });
  return { ok: true };
});

/** 앉을 때 책상에 놓이는 노트북·음료·꾸미기 소품 고르기 (소품은 buyDeco 로 산 것만) */
export const setDesk = callable<'setDesk'>(async (data, uid) => {
  if (!isLaptopId(data.laptop)) throw new HttpsError('invalid-argument', '노트북 종류가 올바르지 않아요.');
  if (!isDrinkId(data.drink)) throw new HttpsError('invalid-argument', '음료 종류가 올바르지 않아요.');
  const deco = data.deco ?? null;
  if (deco !== null && !isDecoId(deco)) throw new HttpsError('invalid-argument', '소품 종류가 올바르지 않아요.');
  const ref = db().doc(`users/${uid}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어 주세요.');
  if (deco && !((snap.get('deskOwned') as string[] | undefined) ?? []).includes(deco)) throw new HttpsError('failed-precondition', '가지고 있지 않은 소품이에요.');
  await ref.update({ desk: deco ? { laptop: data.laptop, drink: data.drink, deco } : { laptop: data.laptop, drink: data.drink } });
  return { ok: true };
});
