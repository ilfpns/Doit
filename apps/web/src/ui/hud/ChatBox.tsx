import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHAT_MAX } from '../../multiplayer/presence';
import { sendChat, toggleChannel, useChatStore, useClassChatRoom, type ChatChannel, type ChatMsg } from '../../hooks/useChat';
import { useAuthStore } from '../../stores/auth';
import { useGameStore } from '../../stores/game';

/** 닫힌 상태에서 새 메시지가 머무는 시간 (index.css 의 chat-fresh 와 맞춘다) */
const FRESH_MS = 12_000;
/** 바닥에서 이만큼 안쪽이면 "맨 아래를 보고 있다" 로 친다 */
const NEAR_BOTTOM_PX = 48;
/** 글자 수가 이만큼 남으면 카운터를 보여준다 */
const COUNT_FROM = CHAT_MAX - 20;

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (at: number) => {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const CHANNEL_NAME: Record<ChatChannel, string> = { class: '반', all: '전체' };

/**
 * 왼쪽 아래 채팅. Enter 로 열고 Enter 로 보내고 Esc 로 닫는다. 열려 있을 때 Tab 으로 반챗/전체챗을 바꾼다.
 * 닫혀 있을 때는 방금 온 메시지만 잠깐 보였다가 사라진다.
 * 패널과 입력창은 항상 그려 두고 클래스만 바꿔서, 열고 닫을 때 부드럽게 넘어가게 한다.
 */
export function ChatBox({ onBubble, extra }: { onBubble: (text: string) => void; /** 채팅 버튼 옆에 붙는 버튼 (동작 등) */ extra?: React.ReactNode }) {
  const channel = useChatStore((s) => s.channel);
  const all = useChatStore((s) => s.msgs);
  const msgs = all[channel];
  const hasClass = !!useClassChatRoom();
  const me = useAuthStore((s) => s.uid);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [now, setNow] = useState(Date.now());
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    useGameStore.setState({ typing: open });
    // visibility 가 풀린 다음 프레임에 포커스하고, 버튼을 눌러 연 경우는 전환(180ms)이 끝난 뒤 한 번 더 잡는다
    const focus = () => open && document.activeElement !== input.current && input.current?.focus();
    const raf = open ? requestAnimationFrame(focus) : 0;
    const late = open ? setTimeout(focus, 200) : undefined;
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(late);
      useGameStore.setState({ typing: false });
    };
  }, [open]);

  // 열 때·채널을 바꿀 때는 곧장 맨 아래로
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    el.scrollTop = el.scrollHeight;
    nearBottom.current = true;
  }, [open, channel]);

  // 새 메시지: 맨 아래를 보고 있었거나 내가 보낸 것일 때만 따라 내려간다
  const last = msgs[msgs.length - 1];
  useEffect(() => {
    const el = list.current;
    if (!el || !last) return;
    if (!nearBottom.current && last.uid !== me) return;
    el.scrollTo({ top: el.scrollHeight, behavior: open && !reducedMotion() ? 'smooth' : 'auto' });
    nearBottom.current = true;
  }, [last?.id]);

  const close = () => {
    setOpen(false);
    setText('');
    input.current?.blur();
  };

  // 닫혀 있을 땐 두 채널의 새 메시지를 같이 보여 준다 (어느 채널인지 작게 표시)
  const fresh = (['class', 'all'] as const)
    .flatMap((ch) => all[ch].filter((m) => now - m.at < FRESH_MS).map((m) => ({ m, ch })))
    .sort((a, b) => a.m.at - b.m.at)
    .slice(-5);

  return (
    <div className="pointer-events-none relative flex w-[min(86vw,380px)] flex-col">
      {/* 메시지 영역: 입력줄 위로 쌓인다. 열린 패널과 닫힌 상태의 말풍선이 같은 자리에서 교차한다 */}
      <div className="absolute inset-x-0 bottom-full mb-1.5">
        <div className={`chat-layer absolute inset-x-0 bottom-0 flex flex-col items-start gap-1 ${open ? 'chat-off' : ''}`}>
          {fresh.map(({ m, ch }) => (
            <FreshLine key={ch + m.id} m={m} mine={m.uid === me} channel={hasClass ? ch : null} />
          ))}
        </div>

        <div
          // 로그를 눌러도 입력창 포커스를 뺏지 않는다 (빈 입력창이 blur 로 닫히는 것 방지)
          onMouseDown={(e) => e.preventDefault()}
          className={`chat-layer panel absolute inset-x-0 bottom-0 overflow-hidden ${open ? 'pointer-events-auto' : 'chat-off'}`}
        >
          {/* 채널 탭: 눌러도 되고 Tab 키로도 바뀐다 */}
          <div className="flex items-center gap-1 border-b border-line px-2 pt-1.5 pb-1">
            {(['class', 'all'] as const).map((ch) => (
              <button
                key={ch}
                tabIndex={-1}
                disabled={ch === 'class' && !hasClass}
                onClick={() => ch !== channel && toggleChannel()}
                className={`rounded-[5px] px-2 py-0.5 text-xs transition-colors duration-150 disabled:opacity-35 ${ch === channel ? 'bg-[rgb(255_154_82/0.16)] text-[#ffba78]' : 'text-dim hover:text-muted'}`}
              >
                {ch === 'class' ? '반챗' : '전체챗'}
              </button>
            ))}
            {hasClass && <span className="ml-auto pr-1 font-pixel text-[11px] text-dim">Tab 전환</span>}
          </div>
          <div
            ref={list}
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
            }}
            className="chat-scroll flex max-h-72 flex-col gap-px overflow-y-auto overscroll-contain px-1.5 py-1.5"
          >
            {msgs.length === 0 ? (
              <div className="px-2 py-1.5 text-[13px] text-dim">{channel === 'class' ? '아직 반챗 메시지가 없어요' : '아직 전체챗 메시지가 없어요'}</div>
            ) : (
              msgs.map((m) => <LogLine key={m.id} m={m} mine={m.uid === me} />)
            )}
          </div>
        </div>
      </div>

      {/* 입력줄: 닫혀 있을 땐 작은 안내 버튼, 열리면 입력창이 같은 자리에서 떠오른다 */}
      <div className="grid">
        <div className={`chat-layer flex w-fit items-center gap-1.5 self-end [grid-area:1/1] ${open ? 'chat-off' : ''}`}>
          <button
            onClick={() => setOpen(true)}
            tabIndex={open ? -1 : 0}
            className="pointer-events-auto rounded-md bg-[#21170f99] px-2.5 py-1 text-xs text-dim outline-none transition-colors hover:text-muted focus-visible:text-muted"
          >
            Enter 채팅
          </button>
          {extra}
        </div>
        <form
          className={`chat-layer chat-input panel flex items-center gap-2 py-1 pr-2 pl-3.5 [grid-area:1/1] ${open ? 'pointer-events-auto' : 'chat-off'}`}
          onSubmit={async (e) => {
            e.preventDefault();
            if (text.trim()) await sendChat(text, onBubble);
            close();
          }}
        >
          <span className={`shrink-0 text-xs ${channel === 'class' ? 'text-[#ffba78]' : 'text-[#9cc7ff]'}`}>{CHANNEL_NAME[channel]}</span>
          <input
            ref={input}
            value={text}
            maxLength={CHAT_MAX}
            tabIndex={open ? 0 : -1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              // Tab: 포커스를 옮기지 않고 반챗/전체챗을 바꾼다
              if (e.key === 'Tab' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                toggleChannel();
              }
            }}
            onBlur={() => !text && setOpen(false)}
            placeholder={channel === 'class' ? '우리 반에게 · Esc 닫기' : '모든 반에게 · Esc 닫기'}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-text outline-none placeholder:text-dim"
          />
          {text.length >= COUNT_FROM && (
            <span className={`shrink-0 text-[11px] tabular-nums ${text.length >= CHAT_MAX ? 'text-accent' : 'text-dim'}`}>
              {text.length}/{CHAT_MAX}
            </span>
          )}
          <kbd
            className={`shrink-0 rounded-[5px] px-1.5 py-0.5 font-pixel text-[11px] shadow-[inset_0_0_0_1px_var(--color-line)] transition-colors duration-150 ${text.trim() ? 'text-accent-soft' : 'text-dim'}`}
          >
            Enter
          </kbd>
        </form>
      </div>
    </div>
  );
}

/** 열린 패널의 한 줄. 내 메시지는 살짝 물들이고, 올리면 시각이 보인다 */
function LogLine({ m, mine }: { m: ChatMsg; mine: boolean }) {
  return (
    <div
      className={`chat-in group flex items-baseline gap-2 rounded-md px-2 py-1 text-[13px] leading-snug transition-colors duration-150 ${mine ? 'bg-[rgb(255_154_82/0.07)] hover:bg-[rgb(255_154_82/0.11)]' : 'hover:bg-white/[0.04]'}`}
    >
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className={mine ? 'text-[#ffba78]' : 'text-muted'}>{m.name}</span>
        <span className="text-text"> {m.text}</span>
      </p>
      <time
        dateTime={new Date(m.at).toISOString()}
        className="shrink-0 text-[11px] text-dim tabular-nums opacity-0 transition-opacity duration-150 group-hover:opacity-100"
      >
        {hhmm(m.at)}
      </time>
    </div>
  );
}

/**
 * 닫힌 상태의 새 메시지. 나타나서 머물다 사라지는 전체 흐름을 CSS 애니메이션 하나로 돌리고,
 * 이미 지난 시간만큼 음수 delay 를 줘서 다시 그려져도 이어서 진행되게 한다.
 */
function FreshLine({ m, mine, channel }: { m: ChatMsg; mine: boolean; channel: ChatChannel | null }) {
  const [age] = useState(() => Math.min(Math.max(0, Date.now() - m.at), FRESH_MS));
  return (
    <div
      className="chat-fresh max-w-full rounded-md bg-[#21170fcc] px-2.5 py-1 text-[13px] leading-snug [overflow-wrap:anywhere]"
      style={{ animationDelay: `${-age}ms` }}
    >
      {channel && <span className={`mr-1.5 text-[11px] ${channel === 'class' ? 'text-[#ffba78]/70' : 'text-[#9cc7ff]/80'}`}>[{CHANNEL_NAME[channel]}]</span>}
      <span className={mine ? 'text-[#ffba78]' : 'text-muted'}>{m.name}</span>
      <span className="text-text"> {m.text}</span>
    </div>
  );
}
