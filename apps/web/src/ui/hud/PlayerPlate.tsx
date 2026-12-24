import { useEffect, useState } from 'react';
import { MENU_BY_ID, activeCafeBuff, levelFromXp, normalizeAppearance } from '@doit/shared';
import { useAuthStore } from '../../stores/auth';
import { AvatarCanvas } from '../AvatarCanvas';
import { Icon } from '../Icon';
import { Bar } from '../kit';

export function PlayerPlate({ onOpen }: { onOpen: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  if (!profile) return null;
  const { xpInLevel, xpNeeded } = levelFromXp(profile.xp ?? 0);

  return (
    <button onClick={onOpen} className="panel pointer-events-auto flex w-60 items-center sm:w-64 gap-3 p-2.5 text-left" title="캐릭터 (C)">
      <div className="shrink-0 overflow-hidden rounded-lg bg-black/30 ring-1 ring-line">
        <AvatarCanvas appearance={normalizeAppearance(profile.appearance)} equipped={profile.equipped} size={46} crop="head" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-bold">{profile.name}</span>
          <span className="text-xs text-accent-soft">Lv.{profile.level}</span>
          {profile.freePoints > 0 && <span className="pulse-soft ml-auto text-[11px] text-accent">+{profile.freePoints}P</span>}
        </div>
        <div className="mt-1.5">
          <Bar value={xpInLevel} max={xpNeeded} />
        </div>
        <div className="mt-1.5 flex items-center gap-3 text-xs text-muted">
          <span className="flex items-center gap-1">
            <Icon name="coins" size={14} className="text-accent-soft" />
            {Math.floor(profile.coins ?? 0).toLocaleString()}
          </span>
          <span className="flex items-center gap-1">
            <Icon name="fire" size={14} className="text-accent" />
            {profile.streak ?? 0}일
          </span>
          <span className="ml-auto text-[11px] text-dim">
            {xpInLevel}/{xpNeeded}
          </span>
        </div>
      </div>
    </button>
  );
}

/** 카페 메뉴 효과가 남아 있으면 프로필 카드 아래에 작게: 컵 + "XP +5% 23분" (20초마다만 다시 그림) */
export function CafeBuffChip() {
  const buff = useAuthStore((s) => s.profile?.cafeBuff);
  const [now, setNow] = useState(Date.now());
  const until = buff?.until ?? 0;
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, [until]);
  const cur = activeCafeBuff(buff, now);
  if (!cur) return null;
  const item = MENU_BY_ID[cur.itemId]!;
  const min = Math.max(1, Math.ceil((cur.until - now) / 60_000));
  return (
    <div className="panel mt-1.5 inline-flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted" title={`${item.label} 효과 중`}>
      <Icon name="coffee" size={13} className="text-accent-soft" />
      <span className="text-ok">XP +{Math.round(item.buff * 100)}%</span>
      <span className="tabular-nums text-dim">{min}분</span>
    </div>
  );
}
