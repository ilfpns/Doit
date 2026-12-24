import { useEffect } from 'react';
import { onValue, ref } from 'firebase/database';
import { DEFAULT_BACKUPS, DEFAULT_STATION, MAX_SONG_SEC, MIN_SONG_SEC, queueOrder, type MusicNow, type MusicState } from '@doit/shared';
import { rtdb } from '../firebase/client';
import { call } from '../firebase/api';
import { serverNow } from '../multiplayer/interact';
import { useAuthStore } from '../stores/auth';
import { useMusicStore } from '../stores/music';
import { useRoomId } from './usePresence';

/**
 * 방 음악: rooms/{방}/music 을 받고, 숨겨 둔 유튜브 플레이어 하나로 튼다.
 * - 신청곡(now)은 모두가 startedAt 기준 같은 지점을 듣는다 (10초마다 3초 넘게 어긋나면 맞춘다)
 * - 신청곡이 없으면 기본 로파이 라이브 (각자 지금 시점부터)
 * - 곡이 끝나면(또는 재생 불가·8분 넘음) 아무나 nextSong 을 부른다. 서버가 한 번만 넘긴다
 * - 음악을 끄면 플레이어를 아예 없앤다 (데이터 절약). 브라우저 정책상 소리는 사용자가 누른 뒤에만 나온다
 */

// ── 유튜브 IFrame API (필요한 것만) ─────────────────────────
interface YTPlayer {
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  setVolume(v: number): void;
  destroy(): void;
}
interface YTEvent {
  data: number;
}
interface YTApi {
  Player: new (
    el: HTMLElement,
    opts: {
      width: number;
      height: number;
      playerVars: Record<string, number | string>;
      events: { onReady: () => void; onStateChange: (e: YTEvent) => void; onError: (e: YTEvent) => void };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTApi & { loaded?: number };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const ENDED = 0;
const PLAYING = 1;
const BUFFERING = 3;
/** 이만큼(초) 넘게 어긋나면 맞춘다 */
const DRIFT_SEC = 3;
const CHECK_MS = 10_000;

let apiPromise: Promise<YTApi> | null = null;
/** iframe_api 스크립트는 한 번만 불러온다 */
function loadApi(): Promise<YTApi> {
  if (window.YT?.Player && window.YT.loaded) return Promise.resolve(window.YT);
  apiPromise ??= new Promise<YTApi>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT!);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      apiPromise = null;
      s.remove();
      reject(new Error('youtube api'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

// ── 플레이어 하나 (React 밖, body 에 붙인 숨은 상자 안) ─────────
let player: YTPlayer | null = null;
let host: HTMLDivElement | null = null;
let ready = false;
/** 켜고 끌 때마다 늘어난다 (불러오는 사이 꺼졌으면 만들지 않게) */
let gen = 0;
/** 지금 플레이어에 올린 곡 key ('default' = 기본 방송) */
let loadedKey: string | null = null;
/** 기본 방송 후보 중 몇 번째 (재생이 안 되면 다음 후보로) */
const STATIONS = [DEFAULT_STATION, ...DEFAULT_BACKUPS];
let station = 0;

const target = (now: MusicNow | null) =>
  now ? { key: now.key, id: now.id, startedAt: now.startedAt as number | null } : { key: 'default', id: STATIONS[station % STATIONS.length]!, startedAt: null };
const offsetSec = (startedAt: number) => Math.max(0, (serverNow() - startedAt) / 1000);

/** 방의 지금 곡을 플레이어에 올린다 (이미 올라가 있으면 그대로) */
function sync() {
  const s = useMusicStore.getState();
  // 방을 막 옮겨 새 방 값을 아직 못 받았으면 기다린다 (그사이 기본 방송이 잠깐 끼지 않게)
  if (!player || !ready || !s.synced) return;
  const t = target(s.now);
  if (loadedKey === t.key) return;
  loadedKey = t.key;
  player.loadVideoById(t.startedAt === null ? { videoId: t.id } : { videoId: t.id, startSeconds: offsetSec(t.startedAt) });
}

/** 곡마다 nextSong 을 부른 횟수 (서버가 아직 이르다고 하면 조금 뒤 다시) */
const asked = new Map<string, number>();
/** 지금 곡이 끝났다: 다음 곡으로 (MIN_SONG_SEC 전이면 그때까지 기다렸다가) */
function finish(key: string) {
  const { now, room } = useMusicStore.getState();
  const n = asked.get(key) ?? 0;
  if (!now || now.key !== key || !room || n < 0 || n >= 3) return;
  asked.set(key, -1); // 부르는 중
  const wait = Math.max(0, now.startedAt + MIN_SONG_SEC * 1000 + 500 - serverNow());
  setTimeout(() => {
    if (useMusicStore.getState().now?.key !== key) return;
    call('nextSong', { room, key })
      .then((r) => {
        if (r.advanced) return;
        asked.set(key, n + 1);
        setTimeout(() => finish(key), 5000);
      })
      .catch(() => asked.set(key, n + 1));
  }, wait);
  if (asked.size > 50) asked.delete(asked.keys().next().value!);
}

/** 어긋남 맞추기 + 끝났는데 끝났다는 신호가 안 온 곡 (들어와 보니 이미 영상 길이를 넘음, 8분 넘음) */
function check() {
  const now = useMusicStore.getState().now;
  if (!player || !ready || !now || loadedKey !== now.key) return;
  const expected = offsetSec(now.startedAt);
  const dur = player.getDuration();
  if (expected >= MAX_SONG_SEC || (dur > 0 && expected > dur + 2)) {
    finish(now.key);
    return;
  }
  if (player.getPlayerState() === PLAYING && Math.abs(player.getCurrentTime() - expected) > DRIFT_SEC) player.seekTo(expected, true);
}

function start() {
  if (player) return;
  const my = ++gen;
  loadApi()
    .then((YT) => {
      if (my !== gen || player) return;
      host = document.createElement('div');
      // 화면에는 안 보이게: 1×1 상자 안에 가둔다 (display:none 이면 재생이 안 되는 브라우저가 있다)
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
      const el = document.createElement('div');
      host.appendChild(el);
      document.body.appendChild(host);
      player = new YT.Player(el, {
        width: 200,
        height: 200,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, fs: 0, rel: 0, iv_load_policy: 3 },
        events: {
          onReady: () => {
            if (my !== gen) return;
            ready = true;
            player?.setVolume(useMusicStore.getState().volume);
            sync();
          },
          onStateChange: (e) => {
            if (my !== gen) return;
            useMusicStore.setState({ playing: e.data === PLAYING || e.data === BUFFERING });
            if (e.data === PLAYING) check();
            if (e.data === ENDED && loadedKey && loadedKey !== 'default') finish(loadedKey);
            // 기본 방송(라이브)이 끊겼으면 잠시 뒤 다시
            if (e.data === ENDED && loadedKey === 'default')
              setTimeout(() => {
                if (my !== gen || loadedKey !== 'default') return;
                loadedKey = null;
                sync();
              }, 5000);
          },
          // 100: 없는 영상, 101·150: 퍼가기 금지. 신청곡이면 다음 곡으로
          onError: () => {
            if (my !== gen) return;
            useMusicStore.setState({ playing: false });
            if (loadedKey && loadedKey !== 'default') finish(loadedKey);
            // 기본 방송이 안 되면 (방송이 끝나 id 가 바뀜 등) 다음 후보로. 한 바퀴 돌면 그만
            else if (loadedKey === 'default' && station < STATIONS.length - 1) {
              station++;
              loadedKey = null;
              sync();
            }
          },
        },
      });
    })
    .catch(() => {
      // 유튜브를 못 불러옴 (네트워크·차단): 꺼 둔 것으로
      if (my === gen) useMusicStore.setState({ playing: false });
    });
}

function stop() {
  gen++;
  try {
    player?.destroy();
  } catch {
    /* 이미 사라진 iframe */
  }
  host?.remove();
  player = null;
  host = null;
  ready = false;
  loadedKey = null;
  useMusicStore.setState({ playing: false });
}

// 개발 중 확인용: 플레이어 상태 (window.__doitMusic())
if (import.meta.env.DEV)
  (window as unknown as { __doitMusic?: () => object }).__doitMusic = () => ({
    ready,
    loadedKey,
    state: player?.getPlayerState(),
    time: player?.getCurrentTime(),
    duration: player?.getDuration(),
  });

/** 자동재생이 막혀 멈춰 있으면 사용자가 아무 데나 누를 때 다시 튼다 */
function resumeOnGesture() {
  if (!player || !ready) return;
  const st = player.getPlayerState();
  if (st !== PLAYING && st !== BUFFERING && st !== ENDED) player.playVideo();
}

/** MainScreen 에서 한 번: 지금 방 음악을 받고, 켜져 있으면 튼다 */
export function useMusic() {
  const room = useRoomId();
  const uid = useAuthStore((s) => s.uid);
  const on = useMusicStore((s) => s.on);

  // 받기: 방을 옮기면 새 방 음악으로
  useEffect(() => {
    useMusicStore.setState({ room, now: null, queue: [], skips: [], synced: false });
    if (!room || !uid) return;
    serverNow(); // 서버 시계 차이 받기 시작
    const off = onValue(
      ref(rtdb, `rooms/${room}/music`),
      (snap) => {
        const v = (snap.val() ?? {}) as MusicState;
        useMusicStore.setState({ now: v.now ?? null, queue: queueOrder(v.queue), skips: Object.keys(v.skips ?? {}), synced: true });
      },
      () => useMusicStore.setState({ synced: true }),
    );
    return () => {
      off();
      useMusicStore.setState({ now: null, queue: [], skips: [], synced: false });
    };
  }, [room, uid]);

  // 틀기: 켜져 있을 때만 플레이어가 있다
  useEffect(() => {
    if (!on) return;
    start();
    const offSub = useMusicStore.subscribe((s, p) => {
      if (s.now !== p.now || s.synced !== p.synced) sync();
      if (s.volume !== p.volume) player?.setVolume(s.volume);
    });
    const timer = setInterval(check, CHECK_MS);
    window.addEventListener('pointerdown', resumeOnGesture, { passive: true });
    window.addEventListener('keydown', resumeOnGesture);
    return () => {
      offSub();
      clearInterval(timer);
      window.removeEventListener('pointerdown', resumeOnGesture);
      window.removeEventListener('keydown', resumeOnGesture);
      stop();
    };
  }, [on]);
}
