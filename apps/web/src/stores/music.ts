import { create } from 'zustand';
import type { MusicNow, MusicQueueItem } from '@doit/shared';

const ON_KEY = 'doit:musicOn';
const VOL_KEY = 'doit:musicVolume';

function load<T>(key: string, parse: (v: string) => T, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : parse(v);
  } catch {
    return fallback;
  }
}
function save(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* 저장 못 해도 이번 탭에서만 기억할 뿐 */
  }
}

interface MusicStore {
  /** 지금 방 (음악을 받는 rooms/{방}) */
  room: string | null;
  /** 지금 방 값을 한 번이라도 받았나 (방을 막 옮겼으면 false) */
  synced: boolean;
  /** 지금 나오는 신청곡 (없으면 각자 기본 로파이) */
  now: MusicNow | null;
  /** 대기열 (신청 순서) */
  queue: [string, MusicQueueItem][];
  /** 지금 곡 넘기기 표를 던진 사람들 */
  skips: string[];
  /** 내가 음악을 켰나 (브라우저 자동재생 정책 때문에 처음엔 꺼져 있고, 눌러야 켜진다) */
  on: boolean;
  volume: number;
  /** 플레이어가 실제로 소리를 내는 중 */
  playing: boolean;
}

export const useMusicStore = create<MusicStore>(() => ({
  room: null,
  synced: false,
  now: null,
  queue: [],
  skips: [],
  on: load(ON_KEY, (v) => v === '1', false),
  volume: load(VOL_KEY, (v) => Math.max(0, Math.min(100, Number(v) || 0)), 40),
  playing: false,
}));

export function setMusicOn(on: boolean) {
  save(ON_KEY, on ? '1' : '0');
  useMusicStore.setState({ on, ...(on ? {} : { playing: false }) });
}

export function setMusicVolume(volume: number) {
  const v = Math.max(0, Math.min(100, Math.round(volume)));
  save(VOL_KEY, String(v));
  useMusicStore.setState({ volume: v });
}

/** 턴테이블이 돌고 있어야 하나: 방에 신청곡이 나오고 있거나, 내가 음악을 켜 둠 (기본 로파이) */
export const isSpinning = (s: Pick<MusicStore, 'now' | 'on'>) => !!s.now || s.on;
