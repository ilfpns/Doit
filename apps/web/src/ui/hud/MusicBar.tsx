import { useEffect, useRef, useState } from 'react';
import { MAX_SONG_SEC, QUEUE_MAX, SONG_COST, USER_QUEUE_MAX, skipsNeeded } from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { useAuthStore } from '../../stores/auth';
import { gameEvents, useGameStore } from '../../stores/game';
import { setMusicOn, setMusicVolume, useMusicStore } from '../../stores/music';
import { useRoomStore } from '../../stores/room';
import { Icon } from '../Icon';
import { Button, Modal } from '../kit';

/** 작은 LP 아이콘 (CSS). 소리가 나는 동안 돈다 */
export function Record({ size = 22, spin }: { size?: number; spin: boolean }) {
  return <i aria-hidden className={`record ${spin ? 'spin' : ''}`} style={{ width: size, height: size }} />;
}

const chip = 'shrink-0 rounded-[5px] px-2 py-1 text-xs outline-none transition-colors disabled:cursor-default disabled:opacity-40';

/** 접어 둔 상태는 다음에 들어와도 그대로 (이 기기에만) */
const COLLAPSE_KEY = 'doit:musicCollapsed';
const readCollapsed = () => {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
};

/** 넘기기에 필요한 표 수 (지금 방에 있는 사람 절반) */
function useNeeded() {
  const online = useRoomStore((s) => Object.values(s.others).filter((o) => !o.offlineAt).length) + 1;
  return skipsNeeded(online);
}

/**
 * 오른쪽 아래 음악 막대: 켜기·끄기, 지금 곡, 소리, 넘기기 투표, 신청.
 * 신청 창(MusicRequestPanel)은 화면 전체를 덮어야 해서 App 이 띄운다 (턴테이블을 눌러도 gameEvents 'openMusic' 으로 열린다)
 */
export function MusicBar({ onOpen }: { onOpen: () => void }) {
  const now = useMusicStore((s) => s.now);
  const on = useMusicStore((s) => s.on);
  const playing = useMusicStore((s) => s.playing);
  const skips = useMusicStore((s) => s.skips);
  const room = useMusicStore((s) => s.room);
  const volume = useMusicStore((s) => s.volume);
  const uid = useAuthStore((s) => s.uid);
  const needed = useNeeded();
  const [volOpen, setVolOpen] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const volRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v);
    setVolOpen(false);
    try {
      localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');
    } catch {
      /* 저장 못 해도 지금만 접힌다 */
    }
  };

  // 잠깐 뜨는 안내는 3초 뒤 지운다
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3000);
    return () => clearTimeout(t);
  }, [note]);

  // 소리 조절 바깥을 누르면 닫는다
  useEffect(() => {
    if (!volOpen) return;
    const onDown = (e: PointerEvent) => volRef.current && !volRef.current.contains(e.target as Node) && setVolOpen(false);
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [volOpen]);

  const voted = !!uid && skips.includes(uid);
  const skip = async () => {
    if (!now || !room || busy) return;
    setBusy(true);
    try {
      const r = await call('skipSong', { room, key: now.key });
      setNote({ ok: true, text: r.skipped ? '다음 곡으로 넘겼어요' : `넘기기 ${r.votes}/${r.needed}` });
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const title = now ? now.title : on ? 'lofi hip hop radio' : '음악 꺼짐';
  const sub = now ? `신청: ${now.byName}` : '기본 로파이';

  // 접으면 돌아가는 LP 하나만 남는다 (누르면 다시 펼침). 음악은 계속 나온다
  if (collapsed)
    return (
      <button
        onClick={() => setCollapsed(false)}
        title={now ? `${now.title} · 펼치기` : '음악 · 펼치기'}
        className="panel pointer-events-auto grid h-9 w-9 place-items-center outline-none hover:brightness-110"
      >
        <Record spin={on && playing} />
      </button>
    );

  return (
    <div className="pointer-events-auto relative flex flex-col items-end">
      {note && <p className={`pop-in mb-1.5 rounded-md bg-[#21170fcc] px-2.5 py-1 text-xs ${note.ok ? 'text-muted' : 'text-bad'}`}>{note.text}</p>}
      <div className="panel flex items-center gap-1 py-1 pr-1 pl-1.5">
        <button
          onClick={() => setMusicOn(!on)}
          title={on ? '음악 끄기' : '음악 켜기'}
          className={`${chip} flex items-center gap-1.5 pl-1 ${on ? 'text-[#ffba78] hover:bg-white/5' : 'text-muted hover:bg-white/5 hover:text-text'}`}
        >
          <Record spin={on && playing} />
          {on ? '끄기' : '음악 켜기'}
        </button>
        <button onClick={onOpen} className="hidden w-[132px] min-w-0 flex-col px-1 text-left outline-none lg:flex" title={now ? now.title : '신청곡이 없으면 기본 로파이가 나와요'}>
          <span className={`truncate text-xs ${on || now ? 'text-text' : 'text-dim'}`}>{title}</span>
          <span className="truncate text-[11px] text-dim">{sub}</span>
        </button>
        {on && (
          <div ref={volRef} className="relative hidden sm:block">
            <button onClick={() => setVolOpen((o) => !o)} className={`${chip} ${volOpen ? 'bg-white/10 text-text' : 'text-dim hover:text-muted'}`} title="소리 크기">
              소리
            </button>
            {volOpen && (
              <div className="panel pop-in absolute right-0 bottom-full mb-2 flex w-44 items-center gap-2 px-3 py-2.5">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volume}
                  onChange={(e) => setMusicVolume(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-[#ff9a52]"
                  aria-label="소리 크기"
                />
                <span className="w-7 text-right text-[11px] text-muted tabular-nums">{volume}</span>
              </div>
            )}
          </div>
        )}
        {now && (
          <button onClick={skip} disabled={voted || busy} className={`${chip} tabular-nums ${voted ? 'text-[#ffba78]' : 'text-dim hover:text-muted'}`} title="방 사람 절반이 누르면 다음 곡으로">
            넘기기 {skips.length}/{needed}
          </button>
        )}
        <button onClick={onOpen} className={`${chip} bg-[rgb(255_154_82/0.16)] text-[#ffba78] hover:bg-[rgb(255_154_82/0.24)]`}>
          신청
        </button>
        <button onClick={() => setCollapsed(true)} className={`${chip} px-1.5 text-dim hover:text-muted`} title="접기" aria-label="음악 막대 접기">
          <Icon name="chevronDown" size={14} />
        </button>
      </div>
    </div>
  );
}

/** 턴테이블을 누르면 신청 창을 연다 */
export function useOpenMusicEvent(open: () => void) {
  useEffect(() => {
    gameEvents.on('openMusic', open);
    return () => {
      gameEvents.off('openMusic', open);
    };
  }, [open]);
}

/** 신청 창: 링크 붙여넣기 → 서버가 코인을 받고 대기열에 올린다. 지금 곡과 대기열도 보여 준다 */
export function MusicRequestPanel({ onClose }: { onClose: () => void }) {
  const now = useMusicStore((s) => s.now);
  const queue = useMusicStore((s) => s.queue);
  const room = useMusicStore((s) => s.room);
  const on = useMusicStore((s) => s.on);
  const playing = useMusicStore((s) => s.playing);
  const coins = useAuthStore((s) => Math.floor(s.profile?.coins ?? 0));
  const uid = useAuthStore((s) => s.uid);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const mine = queue.filter(([, q]) => q.by === uid).length;

  // 입력 중에는 캐릭터가 움직이지 않게
  useEffect(() => {
    useGameStore.setState({ typing: true });
    const raf = requestAnimationFrame(() => input.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      useGameStore.setState({ typing: false });
    };
  }, []);

  const submit = async () => {
    if (!url.trim() || !room || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await call('requestSong', { room, url: url.trim() });
      setUrl('');
      setMsg({ ok: true, text: r.position === 0 ? '신청 완료! 바로 틀어요' : `신청 완료! 대기열 ${r.position}번째` });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="음악 신청">
      <div className="flex w-[min(84vw,400px)] flex-col gap-3" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        {/* 지금 나오는 곡 */}
        <div className="flex items-center gap-3 rounded-lg bg-black/20 px-3 py-2.5 ring-1 ring-line">
          <Record size={30} spin={on && playing} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-text">{now ? now.title : 'lofi hip hop radio'}</div>
            <div className="truncate text-[11px] text-dim">{now ? `신청: ${now.byName}` : '기본 로파이 · 신청곡이 없을 때 나와요'}</div>
          </div>
          {!on && (
            <button onClick={() => setMusicOn(true)} className={`${chip} bg-[rgb(255_154_82/0.16)] text-[#ffba78] hover:bg-[rgb(255_154_82/0.24)]`}>
              음악 켜기
            </button>
          )}
        </div>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={input}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="유튜브 링크 붙여넣기"
            maxLength={300}
            className="input min-w-0 flex-1"
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" icon="coins" disabled={busy || !url.trim() || !room || coins < SONG_COST}>
            {SONG_COST}
          </Button>
        </form>
        <div className="-mt-1 flex items-center justify-between gap-2 text-[11px] text-dim">
          <span>
            한 곡 {SONG_COST}코인 · 최대 {MAX_SONG_SEC / 60}분 · 한 사람 {USER_QUEUE_MAX}곡까지
          </span>
          <span className={`flex shrink-0 items-center gap-1 ${coins < SONG_COST ? 'text-bad' : 'text-muted'}`}>
            <Icon name="coins" size={12} />
            {coins.toLocaleString()}
          </span>
        </div>
        {msg && <p className={`text-xs ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}

        {/* 대기열 */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
            <span>대기열</span>
            <span className="tabular-nums text-dim">
              {queue.length}/{QUEUE_MAX}
              {mine > 0 && ` · 내 신청 ${mine}`}
            </span>
          </div>
          <ol className="chat-scroll flex max-h-52 flex-col gap-px overflow-y-auto overscroll-contain">
            {queue.length === 0 ? (
              <li className="px-2 py-2 text-xs text-dim">기다리는 곡이 없어요</li>
            ) : (
              queue.map(([key, q], i) => (
                <li key={key} className={`flex items-baseline gap-2 rounded-md px-2 py-1.5 text-[13px] ${q.by === uid ? 'bg-[rgb(255_154_82/0.07)]' : ''}`}>
                  <span className="w-4 shrink-0 text-right text-[11px] text-dim tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-text">{q.title}</span>
                  <span className={`shrink-0 text-[11px] ${q.by === uid ? 'text-[#ffba78]' : 'text-dim'}`}>{q.byName}</span>
                </li>
              ))
            )}
          </ol>
        </div>
      </div>
    </Modal>
  );
}
