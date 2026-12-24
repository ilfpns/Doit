import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import {
  MIN_SONG_SEC,
  PLAZA_ROOM,
  QUEUE_MAX,
  SONG_COST,
  USER_QUEUE_MAX,
  isMusicRoom,
  parseYouTubeId,
  queueOrder,
  skipsNeeded,
  type MusicNow,
  type MusicState,
} from '@doit/shared';
import { isAdmin } from './classes';
import { callable, db, HttpsError, rtdb } from './util';

/**
 * 방 음악 (rooms/{방}/music). 규칙상 클라이언트는 읽기만 하고 여기서만 쓴다.
 * - now: 지금 곡. 모두가 startedAt 기준으로 같은 지점을 듣는다
 * - queue: 신청곡 대기열 (push 키 순서 = 신청 순서)
 * - skips: 지금 곡 넘기기 표 (곡이 바뀌면 지운다)
 */

const musicRef = (room: string) => rtdb().ref(`rooms/${room}/music`);

function requireRoom(room: unknown): string {
  if (!isMusicRoom(room)) throw new HttpsError('invalid-argument', '음악을 틀 수 없는 곳이에요.');
  return room;
}

/** 그 방에 있을 수 있는 사람인가: 광장은 누구나, 반 카페는 그 반 사람과 어드민 */
async function requireMember(room: string, uid: string) {
  const user = await db().doc(`users/${uid}`).get();
  if (!user.exists) throw new HttpsError('failed-precondition', '프로필을 먼저 만들어 주세요.');
  const admin = await isAdmin(uid);
  if (room !== PLAZA_ROOM && user.get('classId') !== room && !admin) throw new HttpsError('permission-denied', '우리 반 카페에서만 신청할 수 있어요.');
  return { name: String(user.get('name') ?? '친구').slice(0, 12), admin };
}

/** 대기열 맨 앞 곡을 지금 곡으로 (없으면 지금 곡을 비운다). 표는 지운다 */
function advance(cur: MusicState, now: number): MusicState {
  const [first] = queueOrder(cur.queue);
  const queue = { ...(cur.queue ?? {}) };
  let next: MusicNow | null = null;
  if (first) {
    const [key, item] = first;
    delete queue[key];
    next = { key, id: item.id, title: item.title, by: item.by, byName: item.byName, startedAt: now };
  }
  return { now: next, queue, skips: null };
}

/**
 * 영상 제목 (유튜브 oEmbed). 비공개·퍼가기 금지·없는 영상이면 거부한다.
 * 에뮬레이터에서만: 인터넷이 안 되어 요청 자체가 실패하면 id 를 제목으로 쓴다 (스모크 테스트가 오프라인에서도 돌게)
 */
async function videoTitle(id: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, {
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    if (process.env.FUNCTIONS_EMULATOR === 'true') return id;
    logger.warn('oembed failed', e);
    throw new HttpsError('unavailable', '유튜브에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.');
  }
  if (res.status === 401 || res.status === 403) throw new HttpsError('failed-precondition', '재생할 수 없는 영상이에요 (비공개이거나 퍼가기 금지)');
  if (!res.ok) throw new HttpsError('not-found', '영상을 찾을 수 없어요. 링크를 확인해 주세요.');
  const body = (await res.json().catch(() => null)) as { title?: unknown } | null;
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  return (title || id).slice(0, 100);
}

export const requestSong = callable<'requestSong'>(async (data, uid) => {
  const room = requireRoom(data.room);
  const id = parseYouTubeId(data.url);
  if (!id) throw new HttpsError('invalid-argument', '유튜브 링크를 확인해 주세요.');
  const me = await requireMember(room, uid);

  // 돈을 받기 전에 자리부터 본다 (마지막 확인은 아래 트랜잭션에서 한 번 더)
  const full = (s: MusicState) => {
    const q = queueOrder(s.queue);
    if (q.length >= QUEUE_MAX) return `신청곡이 가득 찼어요 (최대 ${QUEUE_MAX}곡)`;
    if (q.filter(([, v]) => v.by === uid).length >= USER_QUEUE_MAX) return `신청곡은 한 사람당 ${USER_QUEUE_MAX}곡까지 기다릴 수 있어요`;
    return null;
  };
  const ref = musicRef(room);
  const pre = full(((await ref.get()).val() ?? {}) as MusicState);
  if (pre) throw new HttpsError('resource-exhausted', pre);

  const title = await videoTitle(id);

  const userRef = db().doc(`users/${uid}`);
  await db().runTransaction(async (tx) => {
    const coins = ((await tx.get(userRef)).get('coins') as number | undefined) ?? 0;
    if (coins < SONG_COST) throw new HttpsError('failed-precondition', `코인이 부족해요 (${SONG_COST}코인 필요)`);
    tx.update(userRef, { coins: FieldValue.increment(-SONG_COST) });
  });

  const key = ref.child('queue').push().key!;
  let position = 0;
  let refused: string | null = null;
  try {
    const res = await ref.transaction((raw: MusicState | null) => {
      const cur = raw ?? {};
      refused = full(cur);
      if (refused) return; // 취소 (그사이 가득 참)
      const queue = { ...(cur.queue ?? {}), [key]: { id, title, by: uid, byName: me.name, at: Date.now() } };
      position = queueOrder(queue).length - (cur.now ? 0 : 1);
      const next: MusicState = { ...cur, queue };
      return cur.now ? next : advance(next, Date.now());
    });
    if (!res.committed) throw new HttpsError('resource-exhausted', refused ?? '신청하지 못했어요. 다시 해 주세요.');
  } catch (e) {
    // 코인은 받았는데 못 올렸으면 돌려준다
    await userRef.update({ coins: FieldValue.increment(SONG_COST) }).catch((err) => logger.error('refund failed', uid, err));
    throw e instanceof HttpsError ? e : new HttpsError('internal', '신청하지 못했어요. 다시 해 주세요.');
  }
  return { ok: true, position };
});

/**
 * 지금 곡(key)을 다음 곡으로. force 가 아니면 MIN_SONG_SEC 이상 지났을 때만 (끝났다는 신호는 아무나 보낼 수 있으니).
 * 트랜잭션이라 같은 곡에 여러 사람이 동시에 불러도 한 번만 넘어간다
 */
async function advanceIf(room: string, key: string, force: boolean, vote?: string, needVotes?: number) {
  let advanced = false;
  let votes = 0;
  await musicRef(room).transaction((cur: MusicState | null) => {
    advanced = false;
    votes = 0;
    // 처음엔 서버 값을 모르고 null 로 불린다. 그대로 null 을 돌려주면 서버 값과 달라 진짜 값으로 다시 불린다
    if (!cur) return cur;
    if (cur.now?.key !== key) return; // 이미 넘어감: 그대로
    let skips = cur.skips ?? null;
    if (vote) {
      skips = { ...(skips ?? {}), [vote]: true };
      votes = Object.keys(skips).length;
    }
    const elapsed = Date.now() - cur.now.startedAt;
    const ok = force || (needVotes !== undefined ? votes >= needVotes : elapsed >= MIN_SONG_SEC * 1000);
    if (!ok) return vote ? { ...cur, skips } : undefined;
    advanced = true;
    return advance(cur, Date.now());
  });
  return { advanced, votes };
}

export const nextSong = callable<'nextSong'>(async (data) => {
  const room = requireRoom(data.room);
  if (typeof data.key !== 'string' || !data.key || data.key.length > 40) throw new HttpsError('invalid-argument', '곡을 골라 주세요.');
  const { advanced } = await advanceIf(room, data.key, false);
  return { advanced };
});

export const skipSong = callable<'skipSong'>(async (data, uid) => {
  const room = requireRoom(data.room);
  if (typeof data.key !== 'string' || !data.key || data.key.length > 40) throw new HttpsError('invalid-argument', '곡을 골라 주세요.');
  const me = await requireMember(room, uid);
  // 지금 방에 있는 사람 (탭을 닫고 2층에서 자는 사람은 빼고)
  const presence = (await rtdb().ref(`rooms/${room}/presence`).get()).val() as Record<string, { offlineAt?: number }> | null;
  const online = Object.entries(presence ?? {}).filter(([k, p]) => k === uid || !p?.offlineAt).length;
  const needed = skipsNeeded(Math.max(1, online));
  const { advanced, votes } = await advanceIf(room, data.key, me.admin, uid, needed);
  return { votes, needed, skipped: advanced };
});
