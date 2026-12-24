import { useMemo, useState } from 'react';
import { DECOS, DRINKS, LAPTOPS, type DecoId, type Desk } from '@doit/shared';
import { decoPreviewPolys, drinkPreviewPolys, laptopPreviewPolys } from '../game/world/deskItems';
import type { Poly } from '../game/voxel';
import { call, errorMessage } from '../firebase/api';
import { Icon } from './Icon';
import { Button } from './kit';
import { PolyCanvas } from './PolyCanvas';

/** 미리보기 한 칸: 복셀 그림 + 이름 */
function Tile({ polys, label, on, onClick }: { polys: Poly[]; label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`flex flex-col items-center gap-1 rounded-lg bg-black/20 px-1 pb-1.5 pt-1 transition ${on ? 'ring-2 ring-accent ring-offset-2 ring-offset-[#21170f]' : 'ring-1 ring-white/10 hover:ring-white/30'}`}
    >
      <PolyCanvas polys={polys} size={52} pad={0.08} />
      <span className={`w-full truncate text-center text-[10px] leading-tight ${on ? 'text-accent-soft' : 'text-muted'}`}>{label}</span>
    </button>
  );
}

/** 꾸미기 소품 칸: 산 것은 고르기, 안 산 것은 가격 표시 (누르면 아래에 구매 버튼) */
function DecoTile({ polys, label, on, owned, price, onClick }: { polys: Poly[] | null; label: string; on: boolean; owned: boolean; price: number; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`flex flex-col items-center gap-1 rounded-lg bg-black/20 px-1 pb-1.5 pt-1 transition ${on ? 'ring-2 ring-accent ring-offset-2 ring-offset-[#21170f]' : 'ring-1 ring-white/10 hover:ring-white/30'}`}
    >
      {polys ? <PolyCanvas polys={polys} size={52} pad={0.12} /> : <span className="grid h-[52px] w-[52px] place-items-center text-[10px] text-dim">없음</span>}
      <span className={`w-full truncate text-center text-[10px] leading-tight ${on ? 'text-accent-soft' : 'text-muted'}`}>{label}</span>
      <span className={`flex items-center gap-0.5 text-[10px] leading-none ${owned ? 'text-dim' : 'text-accent-soft'}`}>
        {owned ? '보유' : (
          <>
            <Icon name="coins" size={10} />
            {price}
          </>
        )}
      </span>
    </button>
  );
}

/** 책상 꾸미기 소품: 사기(buyDeco, 바로) / 고르기(value.deco, 저장 버튼으로 setDesk) */
function DecoPicker({ value, onChange, owned, coins }: { value: Desk; onChange: (d: Desk) => void; owned: readonly string[]; coins: number }) {
  const decos = useMemo(() => DECOS.map((d) => ({ ...d, polys: decoPreviewPolys(d.id) })), []);
  const [picked, setPicked] = useState<DecoId | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = (id: DecoId | null) => {
    setMsg(null);
    if (id && !owned.includes(id)) {
      setPicked(id);
      return;
    }
    setPicked(null);
    const { deco: _drop, ...rest } = value;
    onChange(id ? { ...rest, deco: id } : rest);
  };
  const buy = async (id: DecoId) => {
    setBusy(true);
    setMsg(null);
    try {
      await call('buyDeco', { decoId: id });
      setPicked(null);
      const { deco: _drop, ...rest } = value;
      onChange({ ...rest, deco: id });
      setMsg({ ok: true, text: '샀어요. 저장하면 책상에 놓여요.' });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const p = picked ? DECOS.find((d) => d.id === picked)! : null;
  return (
    <div>
      <div className="label mb-1.5">꾸미기 소품</div>
      <div className="grid grid-cols-5 gap-2">
        <DecoTile polys={null} label="안 놓기" on={!value.deco && !picked} owned price={0} onClick={() => pick(null)} />
        {decos.map((d) => (
          <DecoTile key={d.id} polys={d.polys} label={d.label} on={picked ? picked === d.id : value.deco === d.id} owned={owned.includes(d.id)} price={d.price} onClick={() => pick(d.id)} />
        ))}
      </div>
      {p && (
        <div className="mt-2 flex items-center gap-3 rounded-[4px] bg-black/20 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-xs font-bold">{p.label}</span>
          <Button size="sm" icon="coins" disabled={busy || coins < p.price} onClick={() => buy(p.id)}>
            구매 · {p.price}코인
          </Button>
        </div>
      )}
      {p && coins < p.price && !msg && <p className="mt-1 text-[11px] text-bad">코인이 부족해요 ({p.price}코인 필요)</p>}
      {msg && <p className={`mt-1 text-[11px] ${msg.ok ? 'text-ok' : 'text-bad'}`}>{msg.text}</p>}
    </div>
  );
}

/** 앉을 때 책상에 놓이는 노트북·음료·꾸미기 소품 고르기 */
export function DeskPicker({ value, onChange, owned = [], coins = 0 }: { value: Desk; onChange: (d: Desk) => void; owned?: readonly string[]; coins?: number }) {
  const laptops = useMemo(() => LAPTOPS.map((l) => ({ ...l, polys: laptopPreviewPolys(l.id) })), []);
  const drinks = useMemo(() => DRINKS.map((d) => ({ ...d, polys: drinkPreviewPolys(d.id) })), []);
  return (
    <div className="space-y-3">
      <div>
        <div className="label mb-1.5">노트북</div>
        <div className="grid grid-cols-4 gap-2">
          {laptops.map((l) => (
            <Tile key={l.id} polys={l.polys} label={l.label} on={value.laptop === l.id} onClick={() => onChange({ ...value, laptop: l.id })} />
          ))}
        </div>
      </div>
      <div>
        <div className="label mb-1.5">음료</div>
        <div className="grid grid-cols-4 gap-2">
          {drinks.map((d) => (
            <Tile key={d.id} polys={d.polys} label={d.label} on={value.drink === d.id} onClick={() => onChange({ ...value, drink: d.id })} />
          ))}
        </div>
      </div>
      <DecoPicker value={value} onChange={onChange} owned={owned} coins={coins} />
      <p className="text-[11px] text-dim">자리에 앉으면 책상 위에 놓여요. 다른 사람에게도 보여요. 카페 메뉴를 주문하면 효과가 끝날 때까지 음료 자리에 놓여요.</p>
    </div>
  );
}
