import { useEffect } from 'react';
import { cafeOf, isCafeId } from '@doit/shared';
import { useAuthStore } from '../stores/auth';
import { gameEvents, useGameStore } from '../stores/game';

/**
 * 어드민이 내 반을 바꾸면 지금 화면도 따라 옮긴다.
 * 카페(1층·2층·회의룸)에 있었으면 로딩 화면을 띄우고 새 반 카페로, 반이 없어지면 광장으로.
 * 방(접속자·채팅)은 usePresence 가 classId 를 보고 알아서 바꾸니, 여기선 화면(층)만 맞춘다.
 */
export function useClassMove() {
  useEffect(() => {
    let prev = useAuthStore.getState().profile?.classId ?? null;
    return useAuthStore.subscribe((s) => {
      const next = s.profile?.classId ?? null;
      if (next === prev || s.profile === undefined) return;
      const before = prev;
      prev = next;
      if (before === null && !isCafeId(next)) return;
      const g = useGameStore.getState();
      // 광장에 있으면 그대로 (문만 새 반으로 열린다). 어드민이 다른 반을 둘러보는 중이어도 그대로
      if (g.floor === 0 || g.visitCafe) return;
      const cafe = cafeOf(next);
      useGameStore.setState({ traveling: cafe ? `${cafe.short} 카페` : '광장' });
      setTimeout(() => {
        useGameStore.setState({ floor: cafe ? 1 : 0, seatId: null });
        gameEvents.emit('restartScene');
      }, 600);
    });
  }, []);
}
