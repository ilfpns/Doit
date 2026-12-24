import { useState } from 'react';
import { ITEMS, ITEM_BUFF_CAP, SLOTS, SLOT_LABELS, itemBuff, normalizeAppearance, type Equipped, type ItemDef, type Slot } from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { useAuthStore } from '../../stores/auth';
import type { Facing } from '../../game/avatar/model';
import { AvatarCanvas, ItemIcon } from '../AvatarCanvas';
import { Icon } from '../Icon';
import { Button, Modal } from '../kit';

const FACINGS: Facing[] = ['pr', 'pc', 'nr', 'nc'];
const pct = (n: number) => `+${Math.round(n * 100)}%`;

/** 아이템 구경(입어보기) → 구매 → 장착 */
export function ShopWindow({ onClose }: { onClose: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  const [slot, setSlot] = useState<Slot | 'mine'>('hat');
  const [picked, setPicked] = useState<ItemDef | null>(null);
  const [facing, setFacing] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!profile) return null;

  const inventory = new Set(profile.inventory ?? []);
  const equipped: Equipped = profile.equipped ?? {};
  const preview: Equipped = picked ? { ...equipped, [picked.slot]: picked.id } : equipped;
  const list = slot === 'mine' ? ITEMS.filter((i) => inventory.has(i.id)) : ITEMS.filter((i) => i.slot === slot);
  const buff = Math.min(itemBuff(equipped), ITEM_BUFF_CAP);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="상점">
      <div className="grid w-[min(90vw,640px)] gap-5 sm:grid-cols-[170px_1fr]">
        <div className="flex flex-col items-center">
          <button onClick={() => setFacing((f) => f + 1)} title="눌러서 돌려보기" className="rounded-xl bg-black/25 p-1 ring-1 ring-line">
            <AvatarCanvas appearance={normalizeAppearance(profile.appearance)} equipped={preview} size={160} facing={FACINGS[facing % 4]} />
          </button>
          <div className="mt-3 flex items-center gap-1.5 text-sm">
            <Icon name="coins" size={16} className="text-accent-soft" />
            {Math.floor(profile.coins).toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-dim">
            장비 보너스 EXP {pct(buff)} <span className="opacity-70">(최대 {pct(ITEM_BUFF_CAP)})</span>
          </div>
          {/* 코인 쓰는 곳 안내 */}
          <div className="mt-3 w-full rounded-[4px] bg-black/20 px-2.5 py-2 text-[10px] leading-relaxed text-dim">
            <div className="mb-0.5 text-muted">코인 사용처</div>
            상점 장비 · 바리스타 카페 메뉴 · 캐릭터(C) 책상 소품·이름표 꾸미기 · 외형 바꾸기 · 음악 신청
          </div>
        </div>

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[...SLOTS, 'mine' as const].map((s) => (
              <button key={s} onClick={() => setSlot(s)} className={`chip ${slot === s ? 'on' : ''}`}>
                {s === 'mine' ? '내 아이템' : SLOT_LABELS[s]}
              </button>
            ))}
          </div>
          <div className="grid max-h-[44vh] grid-cols-1 gap-1.5 overflow-auto pr-1 sm:grid-cols-2">
            {list.length === 0 && <div className="col-span-2 py-8 text-center text-xs text-dim">아직 산 아이템이 없어요</div>}
            {list.map((it) => {
              const owned = inventory.has(it.id);
              const on = equipped[it.slot] === it.id;
              return (
                <button key={it.id} onClick={() => setPicked(picked?.id === it.id ? null : it)} className={`tile ${picked?.id === it.id ? 'on' : ''}`}>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-black/25">
                    <ItemIcon item={it} size={40} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">{it.name}</span>
                    <span className="block truncate text-[11px] text-dim">{it.desc}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-[11px]">
                      <span className="text-ok">EXP {pct(it.buff)}</span>
                      {on ? (
                        <span className="text-accent-soft">장착 중</span>
                      ) : owned ? (
                        <span className="text-muted">보유</span>
                      ) : (
                        <span className="flex items-center gap-0.5 text-muted">
                          <Icon name="coins" size={12} />
                          {it.price}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {picked && (
            <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
              <span className="min-w-0 flex-1 truncate text-sm font-bold">{picked.name}</span>
              {!inventory.has(picked.id) ? (
                <Button icon="coins" disabled={busy || profile.coins < picked.price} onClick={() => run(() => call('buyItem', { itemId: picked.id }), `${picked.name} 구매 완료`)}>
                  {picked.price} 구매
                </Button>
              ) : equipped[picked.slot] === picked.id ? (
                <Button tone="ghost" disabled={busy} onClick={() => run(() => call('equipItem', { slot: picked.slot, itemId: null }), '장착 해제')}>
                  벗기
                </Button>
              ) : (
                <Button disabled={busy} onClick={() => run(() => call('equipItem', { slot: picked.slot, itemId: picked.id }), `${picked.name} 장착`)}>
                  장착
                </Button>
              )}
            </div>
          )}
          {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}
        </div>
      </div>
    </Modal>
  );
}
