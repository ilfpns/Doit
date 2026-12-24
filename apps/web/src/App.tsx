import { useCallback, useEffect, useState } from 'react';
import { activeCafeBuff, isCafeId, normalizeAppearance, normalizeDesk, normalizeTag } from '@doit/shared';
import { PhaserGame } from './game/PhaserGame';
import { isWorkFloor } from './game/world/cafe';
import { useAuthBootstrap } from './hooks/useAuthBootstrap';
import { useMyBubble, usePauseOnLeave, usePresence } from './hooks/usePresence';
import { useAutoPresence } from './hooks/useAutoPresence';
import { useChat } from './hooks/useChat';
import { useMusic } from './hooks/useMusic';
import { useClassMembers } from './multiplayer/sleepers';
import { useClassMove } from './hooks/useClassMove';
import { UpdateBanner } from './ui/hud/UpdateBanner';
import { useVersionCheck } from './hooks/useVersionCheck';
import { EMOTES, type PresenceState } from './multiplayer/presence';
import { useAuthStore } from './stores/auth';
import { gameEvents, useGameStore } from './stores/game';
import { call, errorMessage } from './firebase/api';
import { askNotificationOnce, studyAction, useStudySession } from './hooks/useStudySession';
import { useStudyStore } from './stores/study';
import { useAutoStore } from './stores/auto';
import { Banners } from './ui/hud/Banners';
import { CharacterWindow } from './ui/hud/CharacterWindow';
import { FocusCheckModal } from './ui/hud/FocusCheckModal';
import { ShopWindow } from './ui/hud/ShopWindow';
import { TimerDock } from './ui/hud/TimerDock';
import { StatsWindow } from './ui/hud/StatsWindow';
import { ChatBox } from './ui/hud/ChatBox';
import { ActPicker } from './ui/hud/ActPicker';
import { TravelOverlay, WorldPicker } from './ui/hud/WorldPicker';
import { SidePanel } from './ui/hud/SidePanel';
import { CafeBuffChip, PlayerPlate } from './ui/hud/PlayerPlate';
import { CafeMenu } from './ui/hud/CafeMenu';
import { MusicBar, MusicRequestPanel, useOpenMusicEvent } from './ui/hud/MusicBar';
import { FireworkPicker, FundButton, SpendHost } from './ui/hud/SpendWindows';
import { useCatGoods, useClassFunds } from './hooks/useSpend';
import { Button } from './ui/kit';
import { LoginScreen } from './ui/screens/LoginScreen';
import { OnboardingScreen } from './ui/screens/OnboardingScreen';

/** 화면이 바뀌거나 다른 탭에서 돌아오면 어둠에서 서서히 밝아진다 */
function ScreenFade({ screen }: { screen: string }) {
  const [key, setKey] = useState(0);
  useEffect(() => setKey((k) => k + 1), [screen]);
  useEffect(() => {
    const on = () => document.visibilityState === 'visible' && setKey((k) => k + 1);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return <div key={key} className="screen-fade pointer-events-none fixed inset-0 z-[100] bg-[#0f0907]" />;
}

export function App() {
  useAuthBootstrap();
  useVersionCheck();
  const { status, profile } = useAuthStore();
  const screen = status === 'loading' || (status === 'signedIn' && profile === undefined) ? 'loading' : status === 'signedOut' ? 'login' : !profile ? 'onboarding' : 'main';
  return (
    <>
      <Screen />
      <ScreenFade screen={screen} />
      <UpdateBanner />
    </>
  );
}

function Screen() {
  const { status, profile } = useAuthStore();

  if (status === 'loading' || (status === 'signedIn' && profile === undefined)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#1a120d]">
        <img src="/icon.svg" alt="" className="pulse-soft h-16 w-16" />
        <div className="text-xs text-dim">카페 문 여는 중…</div>
      </div>
    );
  }
  if (status === 'signedOut') return <LoginScreen />;
  if (!profile) return <OnboardingScreen />;
  return <MainScreen />;
}

/** React 상태 → 게임 씬 (외형, 이름, 공부 중 자리 고정) */
function useSyncGame() {
  const profile = useAuthStore((s) => s.profile);
  const status = useStudyStore((s) => s.session?.status);
  useEffect(() => {
    if (profile) useGameStore.setState({ appearance: normalizeAppearance(profile.appearance), name: profile.name, equipped: profile.equipped ?? {} });
  }, [profile?.appearance, profile?.name, JSON.stringify(profile?.equipped ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps
  // 이름표: 산 것 중 고른 것만
  const tagKey = JSON.stringify(profile?.tag ?? {});
  useEffect(() => {
    if (profile) useGameStore.setState({ tag: normalizeTag(profile.tag, profile.tagOwned ?? []) });
  }, [tagKey, profile?.tagOwned?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // 책상: 저장된 노트북·음료·소품 + 카페 메뉴 효과가 남아 있는 동안은 주문한 메뉴가 음료 자리에 (끝나면 타이머로 치운다)
  const buffUntil = profile?.cafeBuff?.until ?? 0;
  const buffItem = profile?.cafeBuff?.itemId;
  useEffect(() => {
    if (!profile) return;
    const apply = () => {
      const buff = activeCafeBuff(profile.cafeBuff, Date.now());
      const d = normalizeDesk(profile.desk);
      useGameStore.setState({ desk: buff ? { ...d, treat: buff.itemId } : d });
    };
    apply();
    const left = buffUntil - Date.now();
    if (left <= 0) return;
    const t = setTimeout(apply, Math.min(left + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [profile?.desk?.laptop, profile?.desk?.drink, profile?.desk?.deco, buffUntil, buffItem]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    useGameStore.setState({ locked: status === 'active' });
  }, [status]);
}

function MainScreen() {
  // 시작 위치: 반이 정해져 있으면 우리 반 카페, 아니면 광장 (게임 씬이 만들어지기 전에 한 번만)
  useState(() => useGameStore.setState({ floor: isCafeId(useAuthStore.getState().profile?.classId) ? 1 : 0 }));
  useStudySession();
  useSyncGame();
  const [charOpen, setCharOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  useOpenMusicEvent(useCallback(() => setMusicOpen(true), []));
  const [emote, setEmote] = useState<PresenceState['emote']>(null);
  usePresence(emote);
  useMyBubble(emote);
  useAutoPresence();
  usePauseOnLeave();
  useChat();
  useMusic();
  useClassMembers();
  useClassMove();
  useClassFunds();
  useCatGoods();
  const sendEmote = (e: string) => setEmote({ e, at: Date.now() });

  // 2층(쉬는 곳)이나 광장(밖)에 있는 동안은 어떤 경로로 왔든 작업 시간이 오르지 않게 멈춘다
  useEffect(() => {
    const check = () => {
      const sess = useStudyStore.getState().session;
      if (!isWorkFloor(useGameStore.getState().floor) && sess?.status === 'active' && !useStudyStore.getState().busy)
        studyAction(() => call('pauseSession', { sessionId: sess.id }), 'paused');
    };
    check();
    const a = useGameStore.subscribe(check);
    const b = useStudyStore.subscribe(check);
    return () => {
      a();
      b();
    };
  }, []);

  // 1층 자리에 앉아 있는데 작업이 멈춰 있으면 다시 이어 간다
  // (같은 계정의 다른 탭이 닫히며 멈췄거나, 서버 응답이 엇갈린 경우). 집중 체크를 놓쳤거나 자리 비움·딴짓이면 두지 않는다
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const sess = useStudyStore.getState().session;
        const g = useGameStore.getState();
        const { idle, ext, desk } = useAutoStore.getState();
        const playing = (desk && desk !== 'browser' ? desk : ext) === 'play';
        // 집중 체크를 놓쳐 멈춘 경우도, 자리 비움 감지로 지금 컴퓨터를 쓰는 게 확인되면 다시 이어 간다
        const verified = useAutoStore.getState().idlePerm === 'granted' && !idle;
        if (sess?.status !== 'paused' || (sess.pauseReason === 'focus_missed' && !verified)) return;
        if (g.floor !== 1 || !g.seatId || g.away || idle || playing || useStudyStore.getState().busy) return;
        if (document.visibilityState !== 'visible') return;
        studyAction(() => call('resumeSession', { sessionId: sess.id }), 'active');
      }, 1500);
    };
    const a = useStudyStore.subscribe(check);
    const b = useGameStore.subscribe((s, prev) => s.seatId !== prev.seatId && check());
    // 자리 비움·딴짓이 끝나면 다시 이어 간다
    const c = useAutoStore.subscribe(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      a();
      b();
      c();
      document.removeEventListener('visibilitychange', check);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // 작업 중에 캐릭터를 움직이면 자동으로 쉬기
  useEffect(() => {
    const onLeave = () => {
      const sess = useStudyStore.getState().session;
      if (sess?.status === 'active') studyAction(() => call('pauseSession', { sessionId: sess.id }), 'paused');
    };
    // 자리에 앉으면 작업 시작 (쉬는 중이면 재개)
    const onSeated = () => {
      // 작업은 우리 반 카페 1층과 회의룸에서만. 2층 라운지(쉬는 곳)와 광장에서는 시작하지 않는다
      if (!isWorkFloor(useGameStore.getState().floor)) return;
      const sess = useStudyStore.getState().session;
      if (useStudyStore.getState().busy) return;
      if (!sess) {
        askNotificationOnce();
        studyAction(() => call('startSession', { category: 'dev', title: '작업' }), 'active');
      } else if (sess.status === 'paused') studyAction(() => call('resumeSession', { sessionId: sess.id }), 'active');
    };
    gameEvents.on('leaveWhileWorking', onLeave);
    gameEvents.on('seated', onSeated);
    return () => {
      gameEvents.off('leaveWhileWorking', onLeave);
      gameEvents.off('seated', onSeated);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || useGameStore.getState().typing) return;
      if (e.key === 'c' || e.key === 'C') setCharOpen((o) => !o);
      if (e.key === 'b' || e.key === 'B') setShopOpen((o) => !o);
      if (e.key === 'Escape') {
        setCharOpen(false);
        setShopOpen(false);
        setMusicOpen(false);
      }
      const n = Number(e.key);
      if (n >= 1 && n <= EMOTES.length) sendEmote(EMOTES[n - 1]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#160d0a]">
      <PhaserGame />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,rgb(255_150_70/0.06),transparent_45%,rgb(18_9_6/0.6)_100%)]" />
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute top-3 left-3 sm:top-4 sm:left-4">
          <PlayerPlate onOpen={() => setCharOpen(true)} />
          <div>
            <CafeBuffChip />
          </div>

        </div>
        <div className="absolute top-3 right-3 sm:top-4 sm:right-4">
          <SidePanel />
        </div>
        <div className="absolute bottom-[132px] left-3 z-10 sm:left-4 min-[1250px]:bottom-4">
          <ChatBox
            onBubble={sendEmote}
            extra={
              <>
                <ActPicker />
                <WorldPicker />
                <FundButton />
                <FireworkPicker />
              </>
            }
          />
        </div>
        <div className="absolute inset-x-0 bottom-3 flex justify-center px-3 sm:bottom-4">
          <TimerDock onOpen={() => setStatsOpen(true)} />
        </div>
        {/* 음악: 좁은 화면에선 채팅 입력줄 위, 넓으면 타이머 옆 오른쪽 아래 */}
        <div className="absolute right-3 bottom-[176px] sm:right-4 md:bottom-[132px] min-[1250px]:bottom-4">
          <MusicBar onOpen={() => setMusicOpen(true)} />
        </div>
        <Banners />
        <FocusCheckModal />
        <CafeMenu />
        {charOpen && <CharacterWindow onClose={() => setCharOpen(false)} />}
        {shopOpen && <ShopWindow onClose={() => setShopOpen(false)} />}
        {statsOpen && <StatsWindow onClose={() => setStatsOpen(false)} />}
        {musicOpen && <MusicRequestPanel onClose={() => setMusicOpen(false)} />}
        <SpendHost />
        <TravelOverlay />
      </div>
    </div>
  );
}
