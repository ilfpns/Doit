import { useEffect, useRef, useState } from 'react';
import {
  CLASS_UPGRADES,
  CUSHION_COST,
  FIREWORKS,
  FIREWORK_COOLDOWN_MS,
  FUND_MAX,
  FUND_MIN,
  OUTFITS,
  OUTFIT_COST,
  UPGRADE_BY_ID,
  cafeOf,
  isCafeId,
  nextUpgrade,
  topDonors,
  topFans,
  type CatGoodsItem,
  type FireworkKind,
} from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { useAuthStore } from '../../stores/auth';
import { gameEvents, useGameStore } from '../../stores/game';
import { useCatGoodsStore, useFundStore } from '../../stores/spend';
import { Icon } from '../Icon';
import { Bar, Button, Modal } from '../kit';

type Msg = { ok: boolean; text: string } | null;
const hudBtn = (on: boolean) => `w-fit rounded-[3px] px-2.5 py-1 text-xs outline-none ${on ? 'bg-[#2a1d14e6] text-[#ffba78]' : 'bg-[#21170f99] text-dim hover:text-muted'}`;

function Coins({ n }: { n: number }) {
  return (
    <span className="flex items-center gap-1 text-xs text-muted">
      <Icon name="coins" size={14} className="text-accent-soft" />
      {Math.floor(n).toLocaleString()}
    </span>
  );
}

/** 입력 중엔 캐릭터가 움직이지 않게 (창이 떠 있는 동안) */
function useTyping() {
  useEffect(() => {
    useGameStore.setState({ typing: true });
    return () => useGameStore.setState({ typing: false });
  }, []);
}

// ── 반 공동 기금 ─────────────────────────────────────────────

/** 채팅 옆 "반 기금" 버튼 (반이 정해진 사람만) */
export function FundButton() {
  const hasClass = useAuthStore((s) => isCafeId(s.profile?.classId));
  if (!hasClass) return null;
  return (
    <div className="pointer-events-auto">
      <button onClick={() => gameEvents.emit('openFund')} className={hudBtn(false)}>
        반 기금
      </button>
    </div>
  );
}

function FundWindow({ onClose }: { onClose: () => void }) {
  const classId = useAuthStore((s) => s.profile?.classId ?? null);
  const coins = useAuthStore((s) => s.profile?.coins ?? 0);
  const doc = useFundStore((s) => (classId ? s.funds[classId] : undefined));
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  useTyping();
  const fund = doc?.fund ?? 0;
  const next = nextUpgrade(fund);
  const donors = topDonors(doc, 5);
  const n = Number(amount);

  const donate = async () => {
    if (busy) return;
    if (!Number.isInteger(n) || n < FUND_MIN || n > FUND_MAX) {
      setMsg({ ok: false, text: `${FUND_MIN}~${FUND_MAX}코인 사이로 넣어 주세요.` });
      return;
    }
    if (coins < n) {
      setMsg({ ok: false, text: `코인이 부족해요 (${n}코인 필요)` });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await call('donateFund', { amount: n });
      const opened = r.unlocked.map((id) => UPGRADE_BY_ID[id].name);
      setMsg({ ok: true, text: opened.length ? `${n}코인을 넣었어요. ${opened.join(', ')} 열림!` : `${n}코인을 넣었어요. 고마워요!` });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title={`${cafeOf(classId)?.name ?? '우리 반'} 기금`}>
      <div className="flex w-[min(86vw,420px)] flex-col gap-4" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="rounded-lg bg-black/20 px-3.5 py-3 ring-1 ring-line">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] text-dim">모인 코인</span>
            <span className="flex items-center gap-1 text-lg text-text">
              <Icon name="coins" size={16} className="text-accent-soft" />
              {Math.floor(fund).toLocaleString()}
            </span>
          </div>
          {next ? (
            <>
              <div className="mt-2">
                <Bar value={fund - next.prev} max={next.upgrade.cost - next.prev} />
              </div>
              <div className="mt-1.5 text-[11px] text-dim">
                다음: <span className="text-muted">{next.upgrade.name}</span> · {next.left.toLocaleString()}코인 남음
              </div>
            </>
          ) : (
            <div className="mt-2 text-[11px] text-accent-soft">모든 장식을 열었어요</div>
          )}
        </div>

        <div>
          <div className="mb-1.5 text-[11px] text-dim">카페 장식 (기금이 모이면 저절로 열려요)</div>
          <div className="flex flex-col gap-1">
            {CLASS_UPGRADES.map((u) => {
              const on = fund >= u.cost;
              return (
                <div key={u.id} className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 ${on ? 'bg-[#ff8a4c1a]' : 'bg-black/15'}`}>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-[3px] ${on ? 'bg-[#ffba78] text-ink' : 'bg-white/5 text-dim'}`}>
                    {on ? <Icon name="check" size={14} /> : <Icon name="sparkles" size={12} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13px] ${on ? 'text-text' : 'text-muted'}`}>{u.name}</span>
                    <span className="block truncate text-[10px] text-dim">{u.desc}</span>
                  </span>
                  <span className={`text-[11px] ${on ? 'text-accent-soft' : 'text-dim'}`}>{on ? '열림' : u.cost.toLocaleString()}</span>
                </div>
              );
            })}
          </div>
        </div>

        {donors.length > 0 && (
          <div>
            <div className="mb-1.5 text-[11px] text-dim">많이 낸 사람</div>
            <ol className="flex flex-col gap-0.5">
              {donors.map((d, i) => (
                <li key={d.uid} className="flex items-center gap-2 text-[12px]">
                  <span className={`w-4 text-right ${i === 0 ? 'text-accent-soft' : 'text-dim'}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-text">{d.name}</span>
                  <span className="text-dim">{d.total.toLocaleString()}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <form
          className="flex flex-col gap-2 border-t border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            donate();
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-dim">
              한 번에 {FUND_MIN}~{FUND_MAX}코인
            </span>
            <Coins n={coins} />
          </div>
          <div className="flex gap-1.5">
            {[10, 50, 100, 500].map((v) => (
              <button type="button" key={v} onClick={() => setAmount(String(v))} className={`chip ${amount === String(v) ? 'on' : ''}`}>
                {v}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))} aria-label="넣을 코인" />
            <Button type="submit" icon="coins" disabled={busy}>
              넣기
            </Button>
          </div>
          {msg && <p className={`text-xs ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}
        </form>
      </div>
    </Modal>
  );
}

// ── 광장 폭죽 ────────────────────────────────────────────────

/** 광장에서만 보이는 "폭죽" 버튼 + 종류 고르기 */
export function FireworkPicker() {
  const inPlaza = useGameStore((s) => s.floor === 0);
  const coins = useAuthStore((s) => s.profile?.coins ?? 0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [readyAt, setReadyAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!inPlaza) return null;

  const launch = async (kind: FireworkKind, price: number) => {
    if (busy) return;
    if (coins < price) {
      setMsg({ ok: false, text: `코인이 부족해요 (${price}코인 필요)` });
      return;
    }
    setBusy(true);
    setOpen(false);
    try {
      await call('launchFirework', { kind });
      setReadyAt(Date.now() + FIREWORK_COOLDOWN_MS);
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={root} className="pointer-events-auto relative">
      <button onClick={() => setOpen((o) => !o)} className={hudBtn(open)}>
        폭죽
      </button>
      {open && (
        <div className="panel absolute bottom-full left-0 mb-1.5 flex w-44 flex-col p-1">
          {FIREWORKS.map((f) => (
            <button
              key={f.id}
              disabled={busy || Date.now() < readyAt}
              onClick={() => launch(f.id, f.price)}
              className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] text-text outline-none transition-colors hover:bg-white/5 disabled:cursor-default disabled:text-dim disabled:hover:bg-transparent"
            >
              <span>{f.name}</span>
              <span className="flex items-center gap-0.5 text-[11px] text-dim">
                <Icon name="coins" size={12} />
                {f.price}
              </span>
            </button>
          ))}
          <div className="px-2.5 pt-1 pb-1.5 text-[10px] text-dim">광장 모두에게 보여요 · 10초에 한 번</div>
        </div>
      )}
      {msg && <div className="panel absolute bottom-full left-0 mb-1.5 w-max max-w-56 px-2.5 py-1.5 text-[11px] text-bad">{msg.text}</div>}
    </div>
  );
}

// ── 고양이 용품 ──────────────────────────────────────────────

interface CatTarget {
  catId: string;
  name: string;
  room: string;
}

/** 화면 전체 위에 뜨는 창들: 반 기금("반 기금" 버튼), 고양이 용품(고양이 메뉴의 "용품 사기") */
export function SpendHost() {
  const [target, setTarget] = useState<CatTarget | null>(null);
  const [fund, setFund] = useState(false);
  useEffect(() => {
    const onCat = (t: CatTarget) => setTarget(t);
    const onFund = () => setFund(true);
    gameEvents.on('openCatGoods', onCat);
    gameEvents.on('openFund', onFund);
    return () => {
      gameEvents.off('openCatGoods', onCat);
      gameEvents.off('openFund', onFund);
    };
  }, []);
  return (
    <>
      {fund && <FundWindow onClose={() => setFund(false)} />}
      {target && <CatGoodsWindow target={target} onClose={() => setTarget(null)} />}
    </>
  );
}

function CatGoodsWindow({ target, onClose }: { target: CatTarget; onClose: () => void }) {
  const goods = useCatGoodsStore((s) => (s.room === target.room ? s.goods[target.catId] : undefined));
  const coins = useAuthStore((s) => s.profile?.coins ?? 0);
  const uid = useAuthStore((s) => s.uid);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const fans = topFans(goods, 3);
  const myPoints = (uid && goods?.fans?.[uid]) || 0;

  const buy = async (item: CatGoodsItem, price: number, label: string) => {
    if (busy) return;
    if (coins < price) {
      setMsg({ ok: false, text: `코인이 부족해요 (${price}코인 필요)` });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await call('buyCatGoods', { room: target.room, catId: target.catId, item });
      setMsg({ ok: true, text: `${target.name}에게 ${label}을(를) 선물했어요` });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const row = (key: string, label: string, desc: string, price: number, state: string | null, onBuy: () => void) => (
    <div key={key} className="flex items-center gap-2.5 rounded-md bg-black/15 px-2.5 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-text">{label}</span>
        <span className="block truncate text-[10px] text-dim">{desc}</span>
      </span>
      {state ? (
        <span className="text-[11px] text-accent-soft">{state}</span>
      ) : (
        <Button size="sm" icon="coins" disabled={busy} onClick={onBuy}>
          {price}
        </Button>
      )}
    </div>
  );

  return (
    <Modal onClose={onClose} title={`${target.name} 용품`}>
      <div className="flex w-[min(86vw,360px)] flex-col gap-3" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="flex items-center justify-between text-[11px] text-dim">
          <span>사 주면 팬 점수가 쌓이고, 1등 팬 곁에 자주 와요</span>
          <Coins n={coins} />
        </div>
        <div className="flex flex-col gap-1">
          {row('cushion', '방석', '쉬는 자리에 폭신한 방석', CUSHION_COST, goods?.cushion ? '있어요' : null, () => buy('cushion', CUSHION_COST, '방석'))}
          {OUTFITS.map((o) => row(o.id, o.name, '입던 옷은 벗고 새로 입어요', OUTFIT_COST, goods?.outfit === o.id ? '입는 중' : null, () => buy(o.id, OUTFIT_COST, o.name)))}
        </div>
        <div className="border-t border-line pt-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-dim">
            <span>팬 순위</span>
            <span>내 점수 {myPoints}</span>
          </div>
          {fans.length ? (
            <ol className="flex flex-col gap-0.5">
              {fans.map((f, i) => (
                <li key={f.uid} className="flex items-center gap-2 text-[12px]">
                  <span className={`w-4 text-right ${i === 0 ? 'text-accent-soft' : 'text-dim'}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-text">{f.name}</span>
                  <span className="text-dim">{f.points}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="text-[11px] text-dim">아직 팬이 없어요. 츄르를 주거나 용품을 사 주면 팬이 돼요</div>
          )}
        </div>
        {msg && <p className={`text-xs ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}
      </div>
    </Modal>
  );
}
