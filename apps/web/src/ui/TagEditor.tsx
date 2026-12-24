import { useState } from 'react';
import { NAME_COLORS, TAG_FRAMES, TITLES, normalizeTag, tagStyle, type NameTag, type TagItem, type TagKind } from '@doit/shared';
import { call, errorMessage } from '../firebase/api';
import { Icon } from './Icon';
import { Button } from './kit';

/** 머리 위 이름표 미리보기 (게임 화면의 AvatarSprite 이름표와 같은 모양) */
function TagPreview({ name, tag }: { name: string; tag: NameTag }) {
  const s = tagStyle(tag);
  return (
    <div className="flex h-[58px] flex-col items-center justify-end rounded-[4px] bg-[#2a1d14] pb-2" style={{ fontFamily: 'Galmuri11, sans-serif' }}>
      {s.title && (
        <span className="text-[10px] leading-tight text-[#ffe3a3]" style={{ textShadow: '0 0 2px #1e140f, 0 0 2px #1e140f, 0 0 2px #1e140f' }}>
          {s.title}
        </span>
      )}
      <span
        className="rounded-[3px] px-[3px] text-[11px] leading-[15px]"
        style={{
          color: s.color ?? '#ffffff',
          textShadow: '0 0 2px #1e140f, 0 0 2px #1e140f, 0 0 2px #1e140f',
          background: s.frame ? `${s.frame.bg}e0` : undefined,
          boxShadow: s.frame ? `inset 0 0 0 1px ${s.frame.line}` : undefined,
        }}
      >
        {name}
      </span>
    </div>
  );
}

const SECTIONS: { kind: TagKind; label: string; items: TagItem[] }[] = [
  { kind: 'title', label: '칭호', items: TITLES },
  { kind: 'color', label: '이름 색', items: NAME_COLORS },
  { kind: 'frame', label: '이름표', items: TAG_FRAMES },
];

/** 이름표 꾸미기: 칭호·이름 색·테두리. 안 산 것은 눌러서 사고(buyTag), 산 것은 누르면 바로 바꾼다(setTag) */
export function TagEditor({ name, tag, owned, coins }: { name: string; tag: NameTag | undefined; owned: readonly string[]; coins: number }) {
  const cur = normalizeTag(tag, owned);
  const [picked, setPicked] = useState<TagItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const preview: NameTag = picked ? { ...cur, [picked.kind]: picked.id } : cur;

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const equip = (next: NameTag) => run(() => call('setTag', { color: next.color ?? null, frame: next.frame ?? null, title: next.title ?? null }));

  const onTile = (it: TagItem) => {
    setMsg(null);
    if (!owned.includes(it.id)) {
      setPicked(picked?.id === it.id ? null : it);
      return;
    }
    setPicked(null);
    // 이미 고른 걸 다시 누르면 빼기
    equip({ ...cur, [it.kind]: cur[it.kind] === it.id ? undefined : it.id });
  };
  const buy = async (it: TagItem) => {
    const ok = await run(() => call('buyTag', { id: it.id }));
    if (!ok) return;
    setPicked(null);
    // 사면 바로 쓴다
    if (await equip({ ...cur, [it.kind]: it.id })) setMsg({ ok: true, text: `${it.label} 샀어요` });
  };

  return (
    <div className="space-y-3">
      <TagPreview name={name} tag={preview} />
      {SECTIONS.map((sec) => (
        <div key={sec.kind}>
          <div className="label mb-1.5">{sec.label}</div>
          <div className="flex flex-wrap gap-1.5">
            {sec.items.map((it) => {
              const mine = owned.includes(it.id);
              const on = cur[sec.kind] === it.id;
              const color = sec.kind === 'color' ? (it as (typeof NAME_COLORS)[number]).color : undefined;
              const frame = sec.kind === 'frame' ? (it as (typeof TAG_FRAMES)[number]) : undefined;
              return (
                <button
                  key={it.id}
                  disabled={busy}
                  onClick={() => onTile(it)}
                  className={`chip ${on || picked?.id === it.id ? 'on' : ''}`}
                  style={frame ? { boxShadow: `inset 0 0 0 1px ${frame.line}`, background: `${frame.bg}cc` } : undefined}
                  title={mine ? (on ? '눌러서 빼기' : '눌러서 쓰기') : `${it.price}코인`}
                >
                  {color && <span className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: color }} />}
                  <span style={color ? { color } : undefined}>{it.label}</span>
                  {!mine && (
                    <span className="flex items-center gap-0.5 text-[10px] text-dim">
                      <Icon name="coins" size={10} />
                      {it.price}
                    </span>
                  )}
                  {on && <Icon name="check" size={12} />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {picked && (
        <div className="flex items-center gap-3 rounded-[4px] bg-black/20 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-xs font-bold">{picked.label}</span>
          <Button size="sm" icon="coins" disabled={busy || coins < picked.price} onClick={() => buy(picked)}>
            구매 · {picked.price}코인
          </Button>
        </div>
      )}
      {picked && coins < picked.price && !msg && <p className="text-[11px] text-bad">코인이 부족해요 ({picked.price}코인 필요)</p>}
      {msg && <p className={`text-[11px] ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}
      <p className="text-[11px] text-dim">한 번 사면 계속 쓸 수 있어요. 고른 이름표는 친구들 화면에도 보여요.</p>
    </div>
  );
}
