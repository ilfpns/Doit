import { useState } from 'react';
import { leaveAndSignOut } from '../../hooks/usePresence';
import { APPEARANCE_CHANGE_COST, cafeOf, STATS, STAT_DESC, STAT_LABELS, levelFromXp, normalizeAppearance, normalizeDesk, sameAppearance, statLevelFromMinutes, totalStat, type Appearance, type Desk, type Stat } from '@doit/shared';
import { call, errorMessage } from '../../firebase/api';
import { useAuthStore } from '../../stores/auth';
import type { Facing } from '../../game/avatar/model';
import { AvatarCanvas } from '../AvatarCanvas';
import { AppearanceEditor } from '../AppearanceEditor';
import { DeskPicker } from '../DeskPicker';
import { TagEditor } from '../TagEditor';
import { Icon, STAT_ICON } from '../Icon';
import { Bar, Button, Modal } from '../kit';

const FACINGS: Facing[] = ['pr', 'pc', 'nr', 'nc'];

export function CharacterWindow({ onClose }: { onClose: () => void }) {
  const { uid, profile } = useAuthStore();
  const [tab, setTab] = useState<'stats' | 'look' | 'desk' | 'tag'>('stats');
  const [look, setLook] = useState<Appearance>(() => normalizeAppearance(profile?.appearance));
  const [desk, setDesk] = useState<Desk>(() => normalizeDesk(profile?.desk));
  const [facing, setFacing] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 반 바꾸기: 고른 반 (한 번 더 눌러야 실제로 옮긴다) */
  if (!profile || !uid) return null;

  const { level, xpInLevel, xpNeeded } = levelFromXp(profile.xp);
  const maxStat = Math.max(10, ...STATS.map((s) => totalStat(s, profile)));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const lookChanged = !sameAppearance(look, profile.appearance);
  // 처음 고르는 외형(예전 계정)은 무료, 그 뒤로 바꿀 때마다 코인
  const lookCost = profile.appearance ? APPEARANCE_CHANGE_COST : 0;
  const lookPoor = lookChanged && (profile.coins ?? 0) < lookCost;
  const savedDesk = normalizeDesk(profile.desk);
  const deskChanged = desk.laptop !== savedDesk.laptop || desk.drink !== savedDesk.drink || desk.deco !== savedDesk.deco;

  return (
    <Modal onClose={onClose} title="캐릭터">
      <div className="grid w-[min(88vw,600px)] gap-5 sm:grid-cols-[180px_1fr]">
        <div className="flex flex-col items-center">
          <button onClick={() => setFacing((f) => f + 1)} title="눌러서 돌려보기" className="rounded-xl bg-black/25 p-1 ring-1 ring-line">
            <AvatarCanvas appearance={tab === 'look' ? look : normalizeAppearance(profile.appearance)} equipped={profile.equipped} size={168} facing={FACINGS[facing % 4]} />
          </button>
          <NameEditor name={profile.name} />
          <div className="text-xs text-accent-soft">Lv.{level}</div>
          <div className="mt-2 w-full">
            <Bar value={xpInLevel} max={xpNeeded} />
            <div className="mt-1 text-right text-[11px] text-dim">
              {xpInLevel} / {xpNeeded}
            </div>
          </div>
          <div className="mt-2 flex w-full justify-around text-xs text-muted">
            <span className="flex items-center gap-1">
              <Icon name="coins" size={14} className="text-accent-soft" />
              {Math.floor(profile.coins)}
            </span>
            <span className="flex items-center gap-1">
              <Icon name="fire" size={14} className="text-accent" />
              {profile.streak}일 연속
            </span>
          </div>
        </div>

        <div>
          <div className="mb-4 flex gap-1.5">
            <button className={`chip ${tab === 'stats' ? 'on' : ''}`} onClick={() => setTab('stats')}>
              스탯
            </button>
            <button className={`chip ${tab === 'look' ? 'on' : ''}`} onClick={() => setTab('look')}>
              외형
            </button>
            <button className={`chip ${tab === 'desk' ? 'on' : ''}`} onClick={() => setTab('desk')}>
              책상
            </button>
            <button className={`chip ${tab === 'tag' ? 'on' : ''}`} onClick={() => setTab('tag')}>
              꾸미기
            </button>
          </div>

          {tab === 'stats' ? (
            <>
              {/* 우리 반: 어드민이 정해 준다 */}
              <div className="mb-4 flex items-baseline justify-between rounded-[4px] bg-black/20 px-3 py-2 text-xs">
                <span className="text-dim">우리 반</span>
                <span className={profile.classId ? 'text-text' : 'text-dim'}>{cafeOf(profile.classId)?.name ?? '아직 없음 (어드민이 정해 줘요)'}</span>
              </div>
              <div className="mb-3 flex justify-between text-xs">
                <span className="text-dim">레벨업마다 포인트 3개</span>
                <span className={profile.freePoints ? 'text-accent' : 'text-dim'}>남은 포인트 {profile.freePoints}</span>
              </div>
              <ul className="space-y-3">
                {STATS.map((s: Stat) => (
                  <li key={s} className="flex items-center gap-3">
                    <Icon name={STAT_ICON[s]} size={18} className="text-muted" />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-baseline justify-between text-xs">
                        <span className="font-bold">{STAT_LABELS[s]}</span>
                        <span className="text-text tabular-nums">{totalStat(s, profile)}</span>
                      </div>
                      <Bar value={totalStat(s, profile)} max={maxStat} tone="cool" />
                      <div className="mt-1 text-[11px] text-dim">
                        {STAT_DESC[s]} · 작업 {statLevelFromMinutes(profile.statXp?.[s] ?? 0)} + 포인트 {profile.stats?.[s] ?? 0}
                      </div>
                    </div>
                    <Button size="sm" tone="ghost" disabled={busy || profile.freePoints < 1} onClick={() => run(() => call('allocateStat', { stat: s, points: 1 }))}>
                      +1
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          ) : tab === 'desk' ? (
            <>
              <DeskPicker value={desk} onChange={setDesk} owned={profile.deskOwned ?? []} coins={profile.coins ?? 0} />
              <Button
                className="mt-4 w-full"
                icon="save"
                disabled={busy || !deskChanged}
                onClick={() => run(() => call('setDesk', { laptop: desk.laptop, drink: desk.drink, deco: desk.deco ?? null }))}
              >
                저장
              </Button>
            </>
          ) : tab === 'tag' ? (
            <TagEditor name={profile.name} tag={profile.tag} owned={profile.tagOwned ?? []} coins={profile.coins ?? 0} />
          ) : (
            <>
              <AppearanceEditor value={look} onChange={setLook} />
              <Button className="mt-4 w-full" icon="save" disabled={busy || !lookChanged || lookPoor} onClick={() => run(() => call('updateAppearance', { appearance: look }))}>
                {lookCost ? `저장 · ${lookCost}코인` : '저장'}
              </Button>
              {lookPoor && <p className="mt-2 text-xs text-bad">코인이 부족해요 ({lookCost}코인 필요)</p>}
              {!lookPoor && lookCost > 0 && <p className="mt-2 text-[11px] text-dim">외형을 바꿀 때마다 {lookCost}코인이 들어요. 이름 바꾸기는 무료예요.</p>}
            </>
          )}
          {error && <p className="mt-2 text-xs text-bad">{error}</p>}
        </div>
      </div>
      {/* 로그아웃: 진행 중인 작업은 저장하고 나간다 */}
      <div className="mt-4 flex justify-end border-t border-line pt-3">
        <button onClick={() => leaveAndSignOut()} className="text-xs text-dim outline-none hover:text-muted">
          로그아웃
        </button>
      </div>
    </Modal>
  );
}

/** 이름: 누르면 바로 고칠 수 있다 (Enter 저장, Esc 취소). 다른 사람과 같은 닉네임은 서버가 막는다 */
function NameEditor({ name }: { name: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const next = value.trim();
    if (!next || next === name) {
      setEditing(false);
      setValue(name);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await call('createProfile', { name: next });
      setEditing(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  if (!editing)
    return (
      <button
        onClick={() => {
          setValue(name);
          setEditing(true);
        }}
        title="눌러서 이름 바꾸기"
        className="mt-3 rounded-[3px] px-1.5 font-bold outline-none hover:bg-white/[0.06]"
      >
        {name}
      </button>
    );
  return (
    <div className="mt-2.5 w-full">
      <input
        autoFocus
        className="input py-1 text-center text-sm"
        maxLength={12}
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') {
            setEditing(false);
            setValue(name);
            setError(null);
          }
          e.stopPropagation();
        }}
        onBlur={() => !busy && save()}
      />
      <p className={`mt-1 text-center text-[10px] ${error ? 'text-bad' : 'text-dim'}`}>{error ?? 'Enter 저장 · Esc 취소'}</p>
    </div>
  );
}
