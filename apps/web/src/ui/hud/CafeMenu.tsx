import { useEffect, useMemo, useState } from 'react';
import { MENU, activeCafeBuff, type MenuId } from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { useAuthStore } from '../../stores/auth';
import { gameEvents } from '../../stores/game';
import { treatPreviewPolys } from '../../game/world/deskItems';
import { useNow } from '../../hooks/useNow';
import { Icon } from '../Icon';
import { PolyCanvas } from '../PolyCanvas';
import { Modal } from '../kit';

const pct = (n: number) => `+${Math.round(n * 100)}%`;

/** 남은 효과 시간 (분, 올림) */
export const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

/** 바리스타에게 다가가면 열리는 메뉴판. 주문하면 코인을 내고 잠깐 XP 보너스, 책상 음료 자리에 그 메뉴가 놓인다 */
export function CafeMenu() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    gameEvents.on('openCafeMenu', show);
    return () => {
      gameEvents.off('openCafeMenu', show);
    };
  }, []);
  if (!open) return null;
  return <MenuWindow onClose={() => setOpen(false)} />;
}

function MenuWindow({ onClose }: { onClose: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  const [busy, setBusy] = useState<MenuId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();
  const items = useMemo(() => MENU.map((m) => ({ ...m, polys: treatPreviewPolys(m.id) })), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!profile) return null;
  const coins = Math.floor(profile.coins ?? 0);
  const cur = activeCafeBuff(profile.cafeBuff, now);

  const order = async (id: MenuId) => {
    setBusy(id);
    setError(null);
    try {
      await call('orderMenu', { itemId: id });
      gameEvents.emit('cafeOrdered', id);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal onClose={onClose} title="카페 메뉴">
      <div className="w-[min(88vw,460px)]">
        <div className="mb-3 flex items-center justify-between text-xs">
          <span className="text-dim">주문하면 잠깐 동안 작업 XP 가 올라요</span>
          <span className="flex items-center gap-1 text-muted">
            <Icon name="coins" size={14} className="text-accent-soft" />
            {coins.toLocaleString()}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {items.map((m) => {
            const mine = cur?.itemId === m.id;
            const poor = coins < m.price;
            return (
              <button key={m.id} disabled={!!busy} onClick={() => order(m.id)} className={`tile flex-col !gap-0.5 text-center ${mine ? 'on' : ''} ${poor ? 'opacity-60' : ''}`}>
                <PolyCanvas polys={m.polys} size={48} pad={0.12} />
                <span className="block text-xs font-bold">{m.label}</span>
                <span className="block text-[11px] text-ok">
                  XP {pct(m.buff)} · {m.min}분
                </span>
                <span className="flex items-center justify-center gap-0.5 text-[11px] text-muted">
                  <Icon name="coins" size={12} />
                  {busy === m.id ? '주문 중' : m.price}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] text-dim">
          {cur
            ? `지금 ${MENU.find((m) => m.id === cur.itemId)?.label} 효과 ${minutesLeft(cur.until, now)}분 남음. 같은 메뉴는 시간이 늘고(최대 2시간), 다른 메뉴는 효과가 바뀌어요.`
            : '보너스는 한 번에 하나. 같은 메뉴를 또 시키면 시간이 늘어나요. 앉으면 책상에 놓여 친구들에게도 보여요.'}
        </p>
        {error && <p className="mt-2 text-xs text-bad">{error}</p>}
      </div>
    </Modal>
  );
}
