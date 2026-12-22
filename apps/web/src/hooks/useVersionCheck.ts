import { useEffect } from 'react';
import { create } from 'zustand';
import { useGameStore } from '../stores/game';

const CHECK_MS = 2 * 60_000;

/** 새 버전이 배포됐는지 (화면 위 안내 띠를 띄운다) */
export const useUpdateStore = create<{ ready: boolean }>(() => ({ ready: false }));
if (import.meta.env.DEV) Object.assign(window, { __doitUpdate: useUpdateStore });

/** 저장된 앱(서비스 워커)을 갱신하고 새로고침: 강력 새로고침과 같은 효과 */
export async function reloadToLatest() {
  const regs = (await navigator.serviceWorker?.getRegistrations().catch(() => [])) ?? [];
  await Promise.all(regs.map((r) => r.update().catch(() => {})));
  const keys = (await caches?.keys().catch(() => [])) ?? [];
  await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  location.reload();
}

/**
 * 새 버전이 배포됐는지 2분마다(그리고 탭으로 돌아올 때) 확인한다.
 * 나왔으면 화면 위에 "새로고침해서 새 버전으로" 안내를 띄운다. 작업·채팅을 끊지 않게 바로 새로고침하지는 않고,
 * 탭을 안 보고 있을 때(다른 창에 있을 때)만 알아서 새로고침한다.
 */
export function useVersionCheck() {
  useEffect(() => {
    if (import.meta.env.DEV) return;
    const autoReloadIfAway = () => {
      if (useUpdateStore.getState().ready && document.visibilityState === 'hidden' && !useGameStore.getState().typing) void reloadToLatest();
    };
    const check = async () => {
      if (useUpdateStore.getState().ready) return autoReloadIfAway();
      const v = await fetch('/version.json', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (v?.id && v.id !== __BUILD_ID__) {
        useUpdateStore.setState({ ready: true });
        autoReloadIfAway();
      }
    };
    const t = setInterval(check, CHECK_MS);
    const onVis = () => (document.visibilityState === 'visible' ? check() : autoReloadIfAway());
    document.addEventListener('visibilitychange', onVis);
    check();
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
}
