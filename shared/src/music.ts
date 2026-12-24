import { PLAZA_ROOM, isCafeId } from './cafes';

/**
 * 방(반 카페·광장)마다 같이 듣는 음악. RTDB rooms/{방}/music 은 서버만 쓴다.
 * 신청곡이 없으면 각자 기본 로파이 라이브를 듣는다 (동기화 없음).
 */

/** 신청곡 한 곡 값 (코인) */
export const SONG_COST = 30;
/** 대기열 최대 곡 수 */
export const QUEUE_MAX = 20;
/** 한 사람이 대기열에 올려 둘 수 있는 곡 수 */
export const USER_QUEUE_MAX = 2;
/** 한 곡 최대 길이(초). 이보다 길면(라이브 등) 누구든 다음 곡으로 넘길 수 있다 */
export const MAX_SONG_SEC = 8 * 60;
/** 곡이 끝났다는 신호를 받아 주는 최소 재생 시간(초). 시작하자마자 넘기는 장난 방지 */
export const MIN_SONG_SEC = 20;
/**
 * 신청곡이 없을 때 틀어 두는 기본 방송: Lofi Girl "lofi hip hop radio - beats to relax/study to" 유튜브 라이브.
 * 라이브라 다 같이 맞출 필요 없이 각자 지금 시점부터 듣는다.
 * Lofi Girl 은 가끔 방송을 새로 열어 id 가 바뀐다 (예전 jfKfPfyJRdk 는 끝난 방송). 2026-12 기준 id.
 * 재생이 안 되면 DEFAULT_BACKUPS 를 차례로 시도한다 (같은 채널의 sleep·summer lofi 라이브)
 */
export const DEFAULT_STATION = 'rFZHOHl-L8A';
export const DEFAULT_BACKUPS = ['VAlMDl00mYY', '0muHFBSiybw'];

/** 지금 나오는 곡 (rooms/{방}/music/now) */
export interface MusicNow {
  /** 곡이 바뀔 때마다 새로 붙는 키 (다음 곡 요청이 겹쳐도 한 번만 넘어가게) */
  key: string;
  /** 유튜브 영상 id (11자) */
  id: string;
  title: string;
  by: string;
  byName: string;
  /** 시작 시각 (서버 시계 ms) */
  startedAt: number;
}

/** 대기열 한 곡 (rooms/{방}/music/queue/{push 키}) */
export interface MusicQueueItem {
  id: string;
  title: string;
  by: string;
  byName: string;
  at: number;
}

export interface MusicState {
  now?: MusicNow | null;
  queue?: Record<string, MusicQueueItem> | null;
  skips?: Record<string, true> | null;
}

/** 음악을 틀 수 있는 방: 반 카페 넷과 광장 */
export function isMusicRoom(room: unknown): room is string {
  return room === PLAZA_ROOM || isCafeId(room);
}

/** 넘기기에 필요한 표 수: 방에 있는 사람의 절반 (올림, 최소 1) */
export function skipsNeeded(online: number): number {
  return Math.max(1, Math.ceil(online / 2));
}

const ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com']);

/**
 * 유튜브 링크(또는 영상 id)에서 영상 id 를 꺼낸다. 모르는 형식이면 null.
 * youtu.be/ID, youtube.com/watch?v=ID, /shorts/ID, /embed/ID, /live/ID, music.youtube.com/watch?v=ID, ID 그대로
 */
export function parseYouTubeId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (ID.test(s)) return s;
  if (!s || s.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined = null;
  if (host === 'youtu.be') id = parts[0];
  else if (YT_HOSTS.has(host)) {
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1];
  }
  return id && ID.test(id) ? id : null;
}

/** 대기열을 신청 순서대로 (push 키는 시간순이라 키 순서 = 신청 순서) */
export function queueOrder(queue: Record<string, MusicQueueItem> | null | undefined): [string, MusicQueueItem][] {
  return Object.entries(queue ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
