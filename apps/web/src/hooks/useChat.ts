import { useEffect } from 'react';
import { create } from 'zustand';
import { limitToLast, onChildAdded, push, query, ref, serverTimestamp } from 'firebase/database';
import { PLAZA_ROOM, isCafeId } from '@doit/shared';
import { rtdb } from '../firebase/client';
import { CHAT_MAX } from '../multiplayer/presence';
import { useAuthStore } from '../stores/auth';
import { useGameStore } from '../stores/game';

export interface ChatMsg {
  id: string;
  uid: string;
  name: string;
  text: string;
  at: number;
}

/** 반챗: 우리 반(어드민이 다른 반에 들어가 있으면 그 반) 카페 채팅. 전체챗: 모든 반이 같이 쓰는 광장 채팅 */
export type ChatChannel = 'class' | 'all';

const KEEP = 40;

/** 두 채널을 같이 받아 둔다 (각각 최근 40개). channel 은 지금 보고·보내는 쪽 */
export const useChatStore = create<{ msgs: Record<ChatChannel, ChatMsg[]>; channel: ChatChannel }>(() => ({
  msgs: { class: [], all: [] },
  channel: 'class',
}));

/** 반챗이 가는 방. 반이 없으면 null (전체챗만 쓸 수 있다) */
function classRoom(classId: string | null | undefined, visit: string | null): string | null {
  if (isCafeId(visit)) return visit;
  return isCafeId(classId) ? classId : null;
}

export function useClassChatRoom() {
  const classId = useAuthStore((s) => s.profile?.classId ?? null);
  const visit = useGameStore((s) => s.visitCafe);
  return classRoom(classId, visit);
}

/** 반이 없으면 반챗을 고를 수 없으니 전체챗으로 */
export function toggleChannel() {
  const has = !!classRoom(useAuthStore.getState().profile?.classId, useGameStore.getState().visitCafe);
  useChatStore.setState((s) => ({ channel: !has ? 'all' : s.channel === 'class' ? 'all' : 'class' }));
}

function useChannel(channel: ChatChannel, roomId: string | null, uid: string | null) {
  useEffect(() => {
    const clear = () => useChatStore.setState((s) => ({ msgs: { ...s.msgs, [channel]: [] } }));
    // 방을 옮기면(반이 바뀜·다른 반 둘러보기) 예전 방 채팅은 지우고 새 방 것을 받는다
    clear();
    if (!roomId || !uid) return;
    const off = onChildAdded(query(ref(rtdb, `rooms/${roomId}/chat`), limitToLast(KEEP)), (snap) => {
      const v = snap.val() as Omit<ChatMsg, 'id'> | null;
      if (!v || typeof v.text !== 'string') return;
      useChatStore.setState((s) => ({ msgs: { ...s.msgs, [channel]: [...s.msgs[channel], { ...v, id: snap.key! }].slice(-KEEP) } }));
    });
    return () => {
      off();
      clear();
    };
  }, [channel, roomId, uid]);
}

export function useChat() {
  const uid = useAuthStore((s) => s.uid);
  const room = useClassChatRoom();
  useChannel('class', room, uid);
  useChannel('all', PLAZA_ROOM, uid);
  // 반이 없으면 전체챗만
  useEffect(() => {
    if (!room) useChatStore.setState({ channel: 'all' });
  }, [room]);
}

let lastSent = 0;

/** 보내기: 지금 고른 채널에 남기고, 머리 위 말풍선으로도 띄운다. 너무 빨리 연달아 보내면 무시한다 */
export async function sendChat(text: string, showBubble: (t: string) => void) {
  const t = text.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
  const { uid, profile } = useAuthStore.getState();
  if (!t || !uid || !profile || Date.now() - lastSent < 800) return false;
  const room = useChatStore.getState().channel === 'class' ? classRoom(profile.classId, useGameStore.getState().visitCafe) : PLAZA_ROOM;
  if (!room) return false;
  lastSent = Date.now();
  showBubble(t);
  await push(ref(rtdb, `rooms/${room}/chat`), {
    uid,
    name: (useGameStore.getState().name || profile.name).slice(0, 12),
    text: t,
    at: serverTimestamp(),
  }).catch(() => {});
  return true;
}
