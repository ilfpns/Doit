// M1 통합 스모크 테스트. 에뮬레이터 위에서 실행한다:
//   npx firebase emulators:exec --project demo-doit "node scripts/smoke.mjs"
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as getAdminDb, Timestamp } from 'firebase-admin/firestore';
import { getDatabase as getAdminRtdb } from 'firebase-admin/database';

const projectId = 'demo-doit';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_DATABASE_EMULATOR_HOST ??= '127.0.0.1:9000';
const adminApp = initAdmin({ projectId, databaseURL: `https://${projectId}-default-rtdb.firebaseio.com` });
const admin = getAdminDb(adminApp);
const rtdb = getAdminRtdb(adminApp);

/** 에뮬레이터 주소의 포트 ("127.0.0.1:8080" → 8080). 기본 포트가 쓰이는 중이면 다른 포트로 띄우고 환경 변수로 넘긴다 */
const port = (host, fallback) => Number(host?.split(':').pop()) || fallback;

function client(name) {
  const app = initializeApp({ apiKey: 'demo-key', projectId, appId: name }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'}`, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', port(process.env.FIRESTORE_EMULATOR_HOST, 8080));
  const fns = getFunctions(app, 'asia-northeast3');
  connectFunctionsEmulator(fns, '127.0.0.1', port(process.env.SMOKE_FUNCTIONS_HOST, Number(process.env.SMOKE_FUNCTIONS_PORT ?? 5001)));
  const call = async (fn, data) => (await httpsCallable(fns, fn)(data)).data;
  return { auth, db, call };
}

async function rejects(promise, code, label) {
  try {
    await promise;
  } catch (e) {
    assert.match(String(e.code), new RegExp(code), label);
    console.log(`  ${label} (${e.code})`);
    return;
  }
  assert.fail(`${label}: should have failed`);
}

const A = client('a');
const B = client('b');
const C = client('c');
const D = client('d');
for (const c of [A, B, C, D]) await signInAnonymously(c.auth);
const uidA = A.auth.currentUser.uid;
const uidC = C.auth.currentUser.uid;
const uidD = D.auth.currentUser.uid;

// 닉네임은 전체에서 겹칠 수 없으므로 실행마다 다른 이름을 쓴다 (에뮬레이터 데이터를 재사용해도 통과하도록).
const RUN = Date.now().toString(36).slice(-4);
// looks/{key} 는 서버와 똑같은 shared/src/unique.ts appearanceKey 로 계산한다 (옷 종류·눈 등이 늘어도 따로 맞출 필요 없게 그 파일을 묶어서 불러온다)
const { buildSync } = await import('esbuild');
const sharedOut = join(tmpdir(), `doit-smoke-shared-${process.pid}.mjs`);
buildSync({ entryPoints: [new URL('../shared/src/index.ts', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'node', outfile: sharedOut, logLevel: 'warning' });
const { appearanceKey: lookKey } = await import(sharedOut);
const STYLES = ['short', 'long', 'spiky', 'bob'];
/** 아직 아무도 안 쓰는 외형 */
async function freeLook() {
  const pick = (n) => Math.floor(Math.random() * n);
  for (;;) {
    const a = { skin: pick(5), hair: pick(8), hairStyle: STYLES[pick(4)], top: pick(8), bottom: pick(8), shoes: pick(4) };
    if (!(await admin.doc(`looks/${lookKey(a)}`).get()).exists) return a;
  }
}

console.log('반 정하기 (어드민만)');
await rejects(A.call('setUserClass', { uid: uidA, classId: 'cafe-2-3' }), 'permission-denied', '어드민 아니면 반 정하기 거부 (프로필 전)');
await A.call('createProfile', { name: `Cheolsu${RUN}` });
const uidB = B.auth.currentUser.uid;
await B.call('createProfile', { name: `영희${RUN}` });
const classId = 'cafe-2-3';
assert.equal((await getDoc(doc(A.db, 'users', uidA))).data().classId, null, '새 사람은 반 없음 (광장만)');
await rejects(B.call('setUserClass', { uid: uidB, classId: 'cafe-2-1' }), 'permission-denied', '어드민 아니면 자기 반도 못 정함');
await rejects(B.call('startSession', { category: 'dev', title: 'x' }), 'failed-precondition', '반 없으면 작업 시작 거부');
// A 를 어드민으로 (config/admins 는 콘솔·관리 스크립트로만 쓴다)
await admin.doc('config/admins').set({ uids: [uidA] });
await rejects(B.call('setUserClass', { uid: uidB, classId }), 'permission-denied', '어드민 목록에 없으면 거부');
const members = async (id) => (await admin.doc(`classes/${id}`).get()).get('memberUids') ?? [];
await A.call('setUserClass', { uid: uidB, classId: 'cafe-2-1' });
assert.equal((await admin.doc(`users/${uidB}`).get()).get('classId'), 'cafe-2-1', '어드민이 정한 반');
assert.ok((await members('cafe-2-1')).includes(uidB), '1반 멤버');
assert.equal((await admin.doc('classes/cafe-2-1').get()).get('name'), '2학년 1반');
await rejects(A.call('setUserClass', { uid: uidB, classId: 'plaza' }), 'invalid-argument', '없는 반 거부');
await rejects(A.call('setUserClass', { uid: 'nobody-here', classId }), 'not-found', '없는 사람 거부');
// 반 옮기기: 예전 반에서 빠지고 새 반에 들어간다
await A.call('setUserClass', { uid: uidB, classId });
await A.call('setUserClass', { uid: uidA, classId });
assert.ok(!(await members('cafe-2-1')).includes(uidB), '1반에서 빠짐');
const cls = (await getDoc(doc(B.db, 'classes', classId))).data();
assert.ok(cls.memberUids.includes(uidA) && cls.memberUids.includes(uidB));
await A.call('setUserClass', { uid: uidB, classId });
assert.equal((await members(classId)).filter((u) => u === uidB).length, 1, '같은 반 다시 정해도 중복 없음');
await rejects(getDoc(doc(B.db, 'classes', 'cafe-2-1')), 'permission-denied', '떠난 반 문서는 못 읽음');
// 미정으로 되돌리면 반 문서에서 빠지고 광장만
await A.call('setUserClass', { uid: uidB, classId: null });
assert.equal((await admin.doc(`users/${uidB}`).get()).get('classId'), null);
assert.ok(!(await members(classId)).includes(uidB), '미정이면 반 멤버 아님');
await A.call('setUserClass', { uid: uidB, classId });
await rejects(setDoc(doc(B.db, 'config', 'admins'), { uids: [uidB] }), 'permission-denied', '어드민 목록 직접 쓰기 거부');
console.log('  어드민만 반을 정하고, 정해진 반 카페에만 들어감');

console.log('닉네임·외형 중복 금지');
const lookA = (await admin.doc(`users/${uidA}`).get()).get('appearance');
assert.equal((await admin.doc(`looks/${lookKey(lookA)}`).get()).get('uid'), uidA, '외형을 안 고르면 빈 랜덤 외형을 선점');
await rejects(C.call('createProfile', { name: ` CHEOL SU${RUN.toUpperCase()}` }), 'already-exists', '대소문자·띄어쓰기만 다른 닉네임 거부');
await rejects(C.call('createProfile', { name: '\u200B\u200B' }), 'invalid-argument', '보이지 않는 글자만 있는 닉네임 거부');
await rejects(C.call('createProfile', { name: `민수${RUN}`, appearance: lookA }), 'already-exists', '남과 똑같은 외형 거부');
await rejects(C.call('createProfile', { name: `민수${RUN}`, appearance: { ...lookA, hair: 99 } }), 'invalid-argument', '잘못된 외형 값 거부');
assert.equal((await admin.doc(`users/${uidC}`).get()).exists, false, '거부되면 프로필도 안 생김');
const lookC = await freeLook();
await C.call('createProfile', { name: `민수${RUN}`, appearance: lookC });
console.log('  다른 이름·외형이면 생성');

// 외형 바꾸기: 새 외형을 선점하고 예전 외형은 풀어 준다
// 외형 바꾸기는 20코인 (처음 만들 때는 무료)
const newA = await freeLook();
await rejects(A.call('updateAppearance', { appearance: newA }), 'failed-precondition', '코인 없으면 외형 변경 거부');
await admin.doc(`users/${uidA}`).update({ coins: 20 });
await A.call('updateAppearance', { appearance: newA });
assert.equal(lookKey((await admin.doc(`users/${uidA}`).get()).get('appearance')), lookKey(newA));
assert.equal((await admin.doc(`users/${uidA}`).get()).get('coins'), 0, '외형 변경 20코인 차감');
assert.equal((await admin.doc(`looks/${lookKey(lookA)}`).get()).exists, false, '예전 외형 선점 해제');
console.log('  updateAppearance 로 외형 변경');
await admin.doc(`users/${uidC}`).update({ coins: 20 });
await C.call('updateAppearance', { appearance: lookA });
assert.equal(lookKey((await admin.doc(`users/${uidC}`).get()).get('appearance')), lookKey(lookA));
console.log('  풀린 외형은 다른 사람이 쓸 수 있음');
await rejects(A.call('updateAppearance', { appearance: lookA }), 'already-exists', '남이 쓰는 외형으로 변경 거부');
await rejects(A.call('updateAppearance', { appearance: { ...newA, hairStyle: 'mohawk' } }), 'invalid-argument', '잘못된 외형 값으로 변경 거부');
await rejects(A.call('updateAppearance', { appearance: { ...newA, topStyle: 'tux' } }), 'invalid-argument', '잘못된 옷 종류로 변경 거부');
assert.equal((await admin.doc(`looks/${lookKey(lookC)}`).get()).exists, false, 'C 의 예전 외형도 풀림');

// 이 기능 전에 만든 계정(선점 문서 없음): 다른 요청을 할 때 대신 선점해 둔다
const legacyName = `옛날${RUN}`;
await admin.doc(`users/${uidD}`).set({ name: legacyName, appearance: lookC, classId: 'cafe-2-3', level: 1, xp: 0, coins: 20 });
const lookD = await freeLook();
await D.call('updateAppearance', { appearance: lookD });
assert.equal((await admin.doc(`looks/${lookKey(lookD)}`).get()).get('uid'), uidD);
await rejects(C.call('createProfile', { name: legacyName }), 'already-exists', '예전 계정 닉네임도 보충 선점');
console.log('  예전 계정은 외형을 바꿀 때 닉네임도 선점');

// 이름 바꾸기: 예전 이름은 풀린다
await C.call('createProfile', { name: `영수${RUN}` });
await D.call('createProfile', { name: `민수${RUN}` });
assert.equal((await admin.doc(`users/${uidD}`).get()).get('name'), `민수${RUN}`);
await rejects(C.call('createProfile', { name: `민수${RUN}` }), 'already-exists', '바꾼 새 이름도 선점');
await C.call('createProfile', { name: legacyName });
assert.equal((await admin.doc(`users/${uidC}`).get()).get('name'), legacyName);
console.log('  이름 바꾸면 예전 이름은 다른 사람이 쓸 수 있음');

console.log('작업 세션');
await rejects(A.call('startSession', { category: 'gaming', title: 'x' }), 'invalid-argument', '없는 작업 종류 거부');
await rejects(A.call('startSession', { category: 'dev', title: '' }), 'invalid-argument', '빈 작업 이름 거부');
const { sessionId } = await A.call('startSession', { category: 'dev', title: 'Doit 로그인 구현' });

// 60초 공부한 것처럼 lastBeat를 당긴다.
const backdate = (sec) =>
  admin.doc(`sessions/${sessionId}`).update({ lastBeat: Timestamp.fromMillis(Date.now() - sec * 1000) });
await backdate(60);
let hb = await A.call('heartbeat', { sessionId });
assert.ok(hb.validSec >= 60 && hb.validSec <= 61, `60초 인정 (got ${hb.validSec})`);
console.log(`  heartbeat 60초 인정 → validSec=${hb.validSec}`);

await backdate(600);
hb = await A.call('heartbeat', { sessionId });
assert.ok(hb.validSec - 60 <= 151, `긴 공백은 150초까지만 (got ${hb.validSec})`);
console.log(`  10분 공백은 150초만 인정 → validSec=${hb.validSec}`);

const paused = await A.call('pauseSession', { sessionId });
assert.equal(paused.status, 'paused');
await backdate(300);
hb = await A.call('heartbeat', { sessionId });
assert.equal(hb.validSec, paused.validSec, '일시정지 중엔 시간 안 쌓임');
console.log('  일시정지 중 시간 안 쌓임');
await A.call('resumeSession', { sessionId });
await rejects(A.call('confirmFocus', { sessionId }), 'failed-precondition', '집중 체크 시간 전 응답 거부');

// 집중 체크를 놓친 상황: 체크 시각을 10분 전으로 당긴다 (응답 기한 5분).
await admin.doc(`sessionSecrets/${sessionId}`).set({ focusCheckAt: Timestamp.fromMillis(Date.now() - 600_000) });
await backdate(60);
hb = await A.call('heartbeat', { sessionId });
assert.equal(hb.status, 'paused');
assert.equal((await admin.doc(`sessions/${sessionId}`).get()).get('pauseReason'), 'focus_missed');
console.log('  집중 체크 놓치면 자동 일시정지');

await A.call('resumeSession', { sessionId });
await admin.doc(`sessionSecrets/${sessionId}`).set({ focusCheckAt: Timestamp.fromMillis(Date.now() - 10_000) });
await A.call('confirmFocus', { sessionId });
console.log('  기한 안에 집중 체크 응답 성공');

console.log('성장 (M2)');
let me = (await admin.doc(`users/${uidA}`).get()).data();
assert.ok(Math.abs(me.xp - 3.5) < 0.05, `210초 → XP 3.5 (got ${me.xp})`);
assert.ok(Math.abs(me.statXp.dev - 3.5) < 0.05, '개발 작업 → 개발력 경험치');
assert.ok(Math.abs(me.coins - 13.5) < 0.05, `코인 = 3.5분 + 첫 출석 10 (got ${me.coins})`);
assert.equal(me.streak, 1);
console.log(`  XP ${me.xp.toFixed(1)}, 개발력 ${me.statXp.dev.toFixed(1)}분, 코인 ${me.coins.toFixed(1)}, 연속 ${me.streak}일`);
await rejects(A.call('allocateStat', { stat: 'dev', points: 1 }), 'failed-precondition', '포인트 없으면 스탯 찍기 거부');

// 레벨업 직전으로 만들고 1분 더 공부
await admin.doc(`users/${uidA}`).update({ xp: 59.5 });
await backdate(60);
await A.call('heartbeat', { sessionId });
me = (await admin.doc(`users/${uidA}`).get()).data();
assert.equal(me.level, 2);
assert.equal(me.freePoints, 3);
console.log('  레벨업 → Lv.2, 자유 포인트 3');
await A.call('allocateStat', { stat: 'focus', points: 2 });
me = (await admin.doc(`users/${uidA}`).get()).data();
assert.equal(me.stats.focus, 2);
assert.equal(me.freePoints, 1);
console.log('  집중력에 2포인트 분배');
await rejects(A.call('allocateStat', { stat: 'focus', points: 5 }), 'failed-precondition', '남은 포인트보다 많이 찍기 거부');

const summary = await A.call('endSession', { sessionId });
const { validSec } = summary;
assert.equal(summary.levelUps, 1);
console.log(`  종료 요약: ${validSec}초, XP +${summary.xpGained}, 코인 +${summary.coinsGained}, 레벨업 ${summary.levelUps}`);
const user = (await admin.doc(`users/${uidA}`).get()).data();
assert.equal(user.activeSessionId, null);
const daily = (await admin.collection('dailyStats').where('uid', '==', uidA).get()).docs[0].data();
assert.equal(daily.totalSec, validSec);
assert.equal(daily.byCategory.dev, validSec);
console.log(`  종료 → dailyStats 개발 ${validSec}초 기록`);

console.log('상점 (M5)');
await admin.doc(`users/${uidA}`).update({ coins: 100 });
await rejects(A.call('buyItem', { itemId: 'crown' }), 'failed-precondition', '코인 부족하면 구매 거부');
await rejects(A.call('equipItem', { slot: 'hat', itemId: 'crown' }), 'failed-precondition', '없는 아이템 장착 거부');
await admin.doc(`users/${uidA}`).update({ coins: 1000 });
await A.call('buyItem', { itemId: 'crown' });
await rejects(A.call('buyItem', { itemId: 'crown' }), 'already-exists', '같은 아이템 두 번 구매 거부');
await rejects(A.call('equipItem', { slot: 'face', itemId: 'crown' }), 'invalid-argument', '다른 슬롯 장착 거부');
await A.call('equipItem', { slot: 'hat', itemId: 'crown' });
me = (await admin.doc(`users/${uidA}`).get()).data();
assert.equal(me.coins, 500);
assert.equal(me.equipped.hat, 'crown');
console.log('  왕관 구매(1000→500) + 장착');
await A.call('equipItem', { slot: 'hat', itemId: null });
assert.equal((await admin.doc(`users/${uidA}`).get()).get('equipped.hat'), undefined);
console.log('  장착 해제');
await rejects(setDoc(doc(A.db, 'users', uidA), { coins: 99999 }, { merge: true }), 'permission-denied', '클라이언트 코인 수정 거부');

console.log('음악 신청');
{
  // B 는 3반, A 는 어드민. 에뮬레이터 데이터를 재사용해도 되게 방 음악을 비우고 시작
  const room = classId;
  const music = rtdb.ref(`rooms/${room}/music`);
  await music.remove();
  await rejects(B.call('requestSong', { room, url: 'https://example.com/watch?v=jNQXAC9IVRw' }), 'invalid-argument', '유튜브 링크가 아니면 거부');
  await rejects(B.call('requestSong', { room: 'cafe-9-9', url: 'jNQXAC9IVRw' }), 'invalid-argument', '없는 방 거부');
  await rejects(B.call('requestSong', { room: 'cafe-2-1', url: 'jNQXAC9IVRw' }), 'permission-denied', '다른 반 카페에는 신청 거부');
  await admin.doc(`users/${uidB}`).update({ coins: 10 });
  await rejects(B.call('requestSong', { room, url: 'https://youtu.be/jNQXAC9IVRw' }), 'failed-precondition', '코인 부족하면 거부');
  assert.equal((await music.get()).exists(), false, '거부되면 아무것도 안 올라감');
  await admin.doc(`users/${uidB}`).update({ coins: 100 });
  // 유튜브 oEmbed 로 제목을 가져온다 (에뮬레이터가 오프라인이면 id 가 제목)
  const first = await B.call('requestSong', { room, url: 'https://youtu.be/jNQXAC9IVRw' });
  assert.equal(first.position, 0, '비어 있으면 바로 재생');
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 70, '30코인 차감');
  let state = (await music.get()).val();
  assert.equal(state.now.id, 'jNQXAC9IVRw');
  assert.equal(state.now.by, uidB);
  assert.ok(state.now.title.length > 0);
  console.log(`  신청 → 바로 재생: ${state.now.title}`);
  const second = await B.call('requestSong', { room, url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3' });
  assert.equal(second.position, 1, '두 번째는 대기열 1번');
  const third = await B.call('requestSong', { room, url: 'jNQXAC9IVRw' });
  assert.equal(third.position, 2);
  await rejects(B.call('requestSong', { room, url: 'jNQXAC9IVRw' }), 'resource-exhausted', '한 사람 대기 2곡 넘으면 거부');
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 10, '거부된 신청은 코인 안 받음');
  const key = state.now.key;
  // 다음 곡: 다른 곡 key 면 무시, 20초 전이면 무시, 지나면 한 번만
  assert.equal((await A.call('nextSong', { room, key: 'not-this-song' })).advanced, false, '다른 곡 key 는 무시');
  assert.equal((await A.call('nextSong', { room, key })).advanced, false, '시작 직후엔 안 넘어감');
  await music.child('now/startedAt').set(Date.now() - 30_000);
  const both = await Promise.all([A.call('nextSong', { room, key }), B.call('nextSong', { room, key })]);
  assert.equal(both.filter((r) => r.advanced).length, 1, '동시에 불러도 한 번만 넘어감');
  state = (await music.get()).val();
  assert.notEqual(state.now.key, key, '새 곡 key');
  assert.equal(Object.keys(state.queue ?? {}).length, 1, '대기열에서 하나 빠짐');
  assert.equal((await B.call('nextSong', { room, key })).advanced, false, '지난 곡 key 로 다시 불러도 무시');
  console.log('  다음 곡은 한 번만 넘어감');
  // 넘기기: 어드민은 바로
  const skip = await A.call('skipSong', { room, key: state.now.key });
  assert.equal(skip.skipped, true, '어드민 넘기기');
  state = (await music.get()).val();
  assert.equal(Object.keys(state.queue ?? {}).length, 0);
  assert.equal(state.skips ?? null, null, '곡이 바뀌면 표 초기화');
  await rejects(setDoc(doc(B.db, 'users', uidB), { coins: 999 }, { merge: true }), 'permission-denied', '클라이언트 코인 수정 거부');
  console.log('  어드민 넘기기 → 마지막 곡');
}

console.log('코인 사용처');
{
  const userB = async () => (await admin.doc(`users/${uidB}`).get()).data();
  // 카페 메뉴: 코인을 내고 XP 보너스 (같은 메뉴는 연장)
  await admin.doc(`users/${uidB}`).update({ coins: 0 });
  await rejects(B.call('orderMenu', { itemId: 'latte' }), 'failed-precondition', '코인 없으면 주문 거부');
  await rejects(B.call('orderMenu', { itemId: 'pizza' }), 'invalid-argument', '없는 메뉴 거부');
  assert.equal((await userB()).cafeBuff, undefined, '거부되면 효과 없음');
  await admin.doc(`users/${uidB}`).update({ coins: 50 });
  const t0 = Date.now();
  const o1 = await B.call('orderMenu', { itemId: 'latte' });
  let u = await userB();
  assert.equal(u.coins, 30, '카페라떼 20코인 차감');
  assert.equal(u.cafeBuff.itemId, 'latte');
  assert.ok(Math.abs(u.cafeBuff.until - (t0 + 30 * 60_000)) < 10_000, '30분 효과');
  const o2 = await B.call('orderMenu', { itemId: 'latte' });
  assert.ok(Math.abs(o2.until - (o1.until + 30 * 60_000)) < 10_000, '같은 메뉴는 시간 연장');
  assert.equal((await userB()).coins, 10);
  await rejects(B.call('orderMenu', { itemId: 'americano' }), 'failed-precondition', '남은 코인보다 비싼 메뉴 거부');
  console.log('  주문 → 코인 차감 + 효과, 같은 메뉴는 연장');
  // 효과 중 작업하면 XP +5%
  const xp0 = (await userB()).xp ?? 0;
  const { sessionId: sb } = await B.call('startSession', { category: 'study', title: '수학' });
  await admin.doc(`sessions/${sb}`).update({ lastBeat: Timestamp.fromMillis(Date.now() - 60_000) });
  const hbB = await B.call('heartbeat', { sessionId: sb });
  const gained = (await userB()).xp - xp0;
  assert.ok(Math.abs(gained - (hbB.validSec / 60) * 1.05) < 0.01, `메뉴 효과 XP +5% (got ${gained.toFixed(3)} for ${hbB.validSec}s)`);
  await B.call('endSession', { sessionId: sb });
  console.log(`  효과 중 ${hbB.validSec}초 작업 → XP ${gained.toFixed(3)} (+5%)`);

  // 책상 꾸미기 소품: 한 번만 사고, 산 것만 놓는다
  await admin.doc(`users/${uidB}`).update({ coins: 200 });
  await B.call('buyDeco', { decoId: 'lamp' });
  await rejects(B.call('buyDeco', { decoId: 'lamp' }), 'already-exists', '같은 소품 두 번 구매 거부');
  await rejects(B.call('buyDeco', { decoId: 'monitor' }), 'failed-precondition', '코인 부족하면 소품 구매 거부');
  await rejects(B.call('setDesk', { laptop: 'mint', drink: 'latte', deco: 'plant' }), 'failed-precondition', '안 산 소품 놓기 거부');
  await B.call('setDesk', { laptop: 'mint', drink: 'latte', deco: 'lamp' });
  u = await userB();
  assert.equal(u.coins, 80, '스탠드 120코인 차감');
  assert.deepEqual(u.deskOwned, ['lamp']);
  assert.deepEqual(u.desk, { laptop: 'mint', drink: 'latte', deco: 'lamp' });
  await B.call('setDesk', { laptop: 'mint', drink: 'latte', deco: null });
  assert.deepEqual((await userB()).desk, { laptop: 'mint', drink: 'latte' }, '소품 빼기');
  console.log('  책상 소품 구매(한 번만) + 놓기/빼기');

  // 이름표 꾸미기: 사고 → 고르기
  await admin.doc(`users/${uidB}`).update({ coins: 1000 });
  for (const id of ['c_mint', 'f_gold', 't_focusgod']) await B.call('buyTag', { id });
  await rejects(B.call('buyTag', { id: 'c_mint' }), 'already-exists', '같은 꾸미기 두 번 구매 거부');
  await rejects(B.call('buyTag', { id: 'nope' }), 'invalid-argument', '없는 꾸미기 거부');
  await rejects(B.call('setTag', { color: null, frame: null, title: 't_regular' }), 'failed-precondition', '안 산 칭호 거부');
  await rejects(B.call('setTag', { color: 'f_gold', frame: null, title: null }), 'invalid-argument', '종류가 다른 꾸미기 거부');
  await B.call('setTag', { color: 'c_mint', frame: 'f_gold', title: 't_focusgod' });
  u = await userB();
  assert.equal(u.coins, 1000 - 100 - 200 - 500, '이름 색 100 + 테두리 200 + 집중의 신 500');
  assert.deepEqual(u.tag, { color: 'c_mint', frame: 'f_gold', title: 't_focusgod' });
  await B.call('setTag', { color: null, frame: 'f_gold', title: null });
  assert.deepEqual((await userB()).tag, { frame: 'f_gold' });
  console.log('  이름표 구매 + 고르기');

  // 외형: 그대로면 무료, 이름만 바꾸면 무료, 바뀌면 20코인
  await admin.doc(`users/${uidB}`).update({ coins: 0 });
  const lookB = (await userB()).appearance;
  await B.call('updateAppearance', { appearance: lookB });
  await B.call('createProfile', { name: `영희2${RUN}` });
  await B.call('createProfile', { name: `영희3${RUN}`, appearance: lookB });
  assert.equal((await userB()).coins, 0, '같은 외형·이름 바꾸기는 무료');
  const lookB2 = await freeLook();
  await rejects(B.call('createProfile', { name: `영희4${RUN}`, appearance: lookB2 }), 'failed-precondition', '이름과 함께 외형 바꿔도 코인 필요');
  await admin.doc(`users/${uidB}`).update({ coins: 25 });
  await B.call('createProfile', { name: `영희4${RUN}`, appearance: lookB2 });
  u = await userB();
  assert.equal(u.coins, 5, '외형 변경 20코인');
  assert.equal(u.name, `영희4${RUN}`);
  console.log('  외형 바꾸기 20코인, 이름 바꾸기 무료');
  await rejects(setDoc(doc(B.db, 'users', uidB), { cafeBuff: { itemId: 'cheesecake', until: Date.now() + 1e9 } }, { merge: true }), 'permission-denied', '클라이언트 메뉴 효과 수정 거부');
  await rejects(setDoc(doc(B.db, 'users', uidB), { tagOwned: ['t_focusgod'] }, { merge: true }), 'permission-denied', '클라이언트 보유 목록 수정 거부');
}

console.log('반 공동 기금');
{
  // B 는 3반, C 는 반 없음. 에뮬레이터 데이터를 재사용해도 되게 기금을 비우고 시작
  const fundRef = admin.doc(`classFunds/${classId}`);
  await fundRef.delete();
  await admin.doc(`users/${uidB}`).update({ coins: 1000 });
  await admin.doc(`users/${uidC}`).update({ coins: 1000 });
  await rejects(C.call('donateFund', { amount: 100 }), 'failed-precondition', '반 없으면 기부 거부');
  assert.equal((await admin.doc(`users/${uidC}`).get()).get('coins'), 1000, '거부되면 코인 그대로');
  await rejects(B.call('donateFund', { amount: 5 }), 'invalid-argument', '최소 금액 미만 거부');
  await rejects(B.call('donateFund', { amount: 1001 }), 'invalid-argument', '한 번 최대 금액 초과 거부');
  await rejects(B.call('donateFund', { amount: 12.5 }), 'invalid-argument', '소수 금액 거부');
  let r = await B.call('donateFund', { amount: 250 });
  assert.equal(r.fund, 250);
  assert.deepEqual(r.unlocked, [], '300 전엔 아무것도 안 열림');
  r = await B.call('donateFund', { amount: 100 });
  assert.equal(r.fund, 350);
  assert.deepEqual(r.unlocked, ['gallery'], '300 넘으면 첫 장식 열림');
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 650, '기부한 만큼 차감');
  await admin.doc(`users/${uidA}`).update({ coins: 1000 });
  r = await A.call('donateFund', { amount: 1000 });
  assert.equal(r.fund, 1350);
  assert.deepEqual(r.unlocked, ['plants', 'rug', 'catTower', 'stringLights'], '한 번에 여러 문턱');
  const fd = (await fundRef.get()).data();
  assert.equal(fd.donors[uidB].total, 350, '사람별 누적');
  assert.equal(fd.donors[uidA].total, 1000);
  await admin.doc(`users/${uidB}`).update({ coins: 5 });
  await rejects(B.call('donateFund', { amount: 10 }), 'failed-precondition', '코인 부족하면 기부 거부');
  assert.equal((await fundRef.get()).get('fund'), 1350, '거부되면 기금 그대로');
  assert.equal((await getDoc(doc(C.db, 'classFunds', classId))).get('fund'), 1350, '다른 반 사람도 기금 읽기 (광장 간판)');
  await rejects(setDoc(doc(B.db, 'classFunds', classId), { fund: 99999 }), 'permission-denied', '클라이언트 기금 수정 거부');
  console.log('  기부 → 누적 → 문턱마다 장식 열림');
}

console.log('광장 폭죽');
{
  const list = rtdb.ref('rooms/plaza/fireworks');
  await list.remove();
  await rtdb.ref(`rooms/plaza/presence/${uidB}`).remove();
  await admin.doc(`users/${uidB}`).update({ coins: 120, fireworkAt: 0 });
  await rejects(B.call('launchFirework', { kind: 'gold' }), 'failed-precondition', '광장에 없으면 거부');
  await rtdb.ref(`rooms/plaza/presence/${uidB}`).set({ name: 'b', col: 1, row: 1, state: 'idle' });
  await rejects(B.call('launchFirework', { kind: 'nuke' }), 'invalid-argument', '없는 폭죽 거부');
  await B.call('launchFirework', { kind: 'gold' });
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 70, '50코인 차감');
  let evs = Object.values((await list.get()).val() ?? {});
  assert.equal(evs.length, 1);
  assert.equal(evs[0].by, uidB);
  assert.equal(evs[0].kind, 'gold');
  assert.ok(Math.abs(evs[0].at - Date.now()) < 10_000, '서버 시각');
  await rejects(B.call('launchFirework', { kind: 'color' }), 'resource-exhausted', '10초 안에 또 쏘기 거부');
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 70, '거부되면 코인 그대로');
  await admin.doc(`users/${uidB}`).update({ fireworkAt: Date.now() - 11_000 });
  await rejects(B.call('launchFirework', { kind: 'heart' }), 'failed-precondition', '코인 부족 (하트 100) 거부');
  // 1분 지난 기록은 다음에 쏠 때 치운다
  await list.child('old-one').set({ by: 'x', byName: 'x', kind: 'gold', at: Date.now() - 120_000 });
  await B.call('launchFirework', { kind: 'color' });
  assert.equal((await admin.doc(`users/${uidB}`).get()).get('coins'), 20);
  evs = (await list.get()).val() ?? {};
  assert.equal(evs['old-one'], undefined, '오래된 폭죽 정리');
  assert.equal(Object.keys(evs).length, 2);
  await rtdb.ref(`rooms/plaza/presence/${uidB}`).remove();
  console.log('  폭죽 50코인 + 10초 제한 + 오래된 기록 정리');
}

console.log('고양이 용품');
{
  const room = classId;
  const cat = 'cat-calico';
  const lock = rtdb.ref(`rooms/${room}/interact/${cat}`);
  const goodsRef = admin.doc(`catGoods/${room}_${cat}`);
  await goodsRef.delete();
  await lock.remove();
  const coinsB = async () => (await admin.doc(`users/${uidB}`).get()).get('coins');
  await admin.doc(`users/${uidB}`).update({ coins: 100 });
  await rejects(B.call('payChuru', { room, catId: cat, at: 123 }), 'failed-precondition', '잠금 없이 츄르 결제 거부');
  assert.equal(await coinsB(), 100, '잠금이 없으면 돈 안 받음');
  const at = Date.now();
  const treat = (uid, t) => ({ uid, name: 'x', kind: 'treat', at: t, busy: t + 15_000, until: t + 15_000, col: 3, row: 2 });
  await lock.set(treat(uidB, at));
  await B.call('payChuru', { room, catId: cat, at });
  assert.equal(await coinsB(), 90, '츄르 10코인');
  const paid = (await lock.get()).val();
  assert.ok(paid.paidAt >= at, '잠금에 결제 시각');
  assert.ok(paid.busy > paid.paidAt && paid.until >= paid.busy, '반응·쿨타임은 결제 시각부터');
  assert.equal((await goodsRef.get()).get(`fans.${uidB}`), 1, '츄르 팬 점수 1');
  await rejects(B.call('payChuru', { room, catId: cat, at }), 'failed-precondition', '같은 잠금 두 번 결제 거부');
  const at2 = Date.now();
  await lock.set(treat(uidA, at2));
  await rejects(B.call('payChuru', { room, catId: cat, at: at2 }), 'failed-precondition', '남의 잠금으로 결제 거부');
  assert.equal(await coinsB(), 90, '거부되면 코인 그대로');
  await rejects(C.call('payChuru', { room, catId: cat, at: at2 }), 'permission-denied', '다른 반(반 없음) 고양이 거부');
  await rejects(B.call('payChuru', { room, catId: 'cat-tiger', at: at2 }), 'invalid-argument', '없는 고양이 거부');
  await lock.remove();

  await admin.doc(`users/${uidB}`).update({ coins: 400 });
  await B.call('buyCatGoods', { room, catId: cat, item: 'cushion' });
  assert.equal(await coinsB(), 200, '방석 200');
  await rejects(B.call('buyCatGoods', { room, catId: cat, item: 'cushion' }), 'already-exists', '방석 두 번 거부');
  await B.call('buyCatGoods', { room, catId: cat, item: 'scarf' });
  assert.equal(await coinsB(), 50, '옷 150');
  await rejects(B.call('buyCatGoods', { room, catId: cat, item: 'scarf' }), 'already-exists', '이미 입은 옷 거부');
  await rejects(B.call('buyCatGoods', { room, catId: cat, item: 'ribbon' }), 'failed-precondition', '코인 부족하면 옷 거부');
  await rejects(B.call('buyCatGoods', { room, catId: cat, item: 'crown' }), 'invalid-argument', '없는 용품 거부');
  await rejects(B.call('buyCatGoods', { room: 'cafe-2-1', catId: cat, item: 'cushion' }), 'permission-denied', '다른 반 고양이 거부');
  const g = (await goodsRef.get()).data();
  assert.equal(g.cushion, true);
  assert.equal(g.outfit, 'scarf');
  assert.equal(g.fans[uidB], 1 + 20 + 15, '팬 점수 누적 (츄르 1 + 방석 20 + 옷 15)');
  assert.ok(g.fanNames[uidB]);
  assert.equal((await getDoc(doc(B.db, 'catGoods', `${room}_${cat}`))).get('outfit'), 'scarf', '클라이언트 읽기');
  await rejects(setDoc(doc(B.db, 'catGoods', `${room}_${cat}`), { outfit: 'santa' }), 'permission-denied', '클라이언트 용품 수정 거부');
  console.log('  츄르 10코인 (잠금 확인 후) + 방석·옷 + 팬 점수');
}

console.log('보안 규칙');
await rejects(setDoc(doc(A.db, 'users', uidA), { xp: 99999 }, { merge: true }), 'permission-denied', '클라이언트 xp 수정 거부');
const look = await freeLook();
await rejects(setDoc(doc(A.db, 'users', uidA), { appearance: look }, { merge: true }), 'permission-denied', '본인 외형도 직접 변경 거부 (updateAppearance 만)');
await rejects(setDoc(doc(A.db, 'users', uidA), { name: '아무개' }, { merge: true }), 'permission-denied', '닉네임 직접 변경 거부');
await rejects(setDoc(doc(B.db, 'users', uidA), { appearance: look }, { merge: true }), 'permission-denied', '남의 외형 변경 거부');
await rejects(getDoc(doc(A.db, 'looks', lookKey(newA))), 'permission-denied', '외형 선점 문서 읽기 거부');
await rejects(setDoc(doc(A.db, 'names', 'anything'), { uid: uidA }), 'permission-denied', '닉네임 선점 문서 쓰기 거부');
await rejects(getDoc(doc(A.db, 'sessionSecrets', sessionId)), 'permission-denied', '집중 체크 시각 읽기 거부');
await rejects(getDoc(doc(B.db, 'sessions', sessionId)), 'permission-denied', '남의 세션 읽기 거부');
await rejects(getDoc(doc(A.db, 'inviteCodes', 'ANY123')), 'permission-denied', '서버 전용 컬렉션 읽기 거부');

console.log('\n스모크 테스트 통과');
process.exit(0);
