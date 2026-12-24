import { create } from 'zustand';
import Phaser from 'phaser';
import { DEFAULT_APPEARANCE, DEFAULT_DESK, type ActState, type Appearance, type Desk, type Equipped, type NameTag } from '@doit/shared';
import type { Facing, Pose } from '../game/avatar/model';
import type { Bubble } from '../multiplayer/presence';

interface GameState {
  /** React → 씬 */
  appearance: Appearance;
  equipped: Equipped;
  /** 앉으면 책상에 놓이는 노트북·음료·소품 (+ 효과 중인 카페 메뉴) */
  desk: Desk;
  name: string;
  /** 이름 색·이름표 테두리·칭호 */
  tag: NameTag;
  /** 지금 있는 곳 (0: 광장, 1: 우리 반 카페 1층, 2: 라운지, 3: 회의룸) */
  floor: 0 | 1 | 2 | 3;
  /** 계단으로 막 올라왔/내려왔으면 계단 입구에서, 문으로 드나들었으면 문 앞에서 시작 */
  arrivedVia: 'stairs' | 'door' | 'wake' | null;
  /** 다른 곳으로 가는 중 (로딩 화면에 보일 이름). 도착한 씬이 지운다 */
  traveling: string | null;
  /** 어드민이 다른 반 카페에 들어가 있으면 그 반 id (아니면 우리 반) */
  visitCafe: string | null;
  /** 자리를 비운 동안 2층에서 자고 있던 자리 (돌아오면 여기서 일어난다) */
  wakeAt: { col: number; row: number; facing: Facing; seated?: boolean } | null;
  away: boolean;
  /** 로그인 전 배경으로만 보여줄 때: 내 캐릭터를 숨긴다 */
  spectator: boolean;
  /** 공부 세션이 진행 중(active)이면 자리에 묶인다 */
  locked: boolean;
  /** 내 머리 위 말풍선 */
  myBubble: Bubble | null;
  /** 채팅 입력 중이면 키보드 이동을 끈다 */
  typing: boolean;
  /** 지금 하는 동작 (춤·기타 등). React 가 시작하고, 씬이 움직이거나 끝나면 지운다 */
  act: ActState | null;
  /** 씬 → React */
  seatId: string | null;
  nearSeatId: string | null;
  zone: string | null;
  player: { col: number; row: number };
  /** 실시간 전송용 정밀 위치 */
  pos: { col: number; row: number; facing: Facing; angle: number; pose: Pose };
}

export const useGameStore = create<GameState>(() => ({
  appearance: DEFAULT_APPEARANCE,
  equipped: {},
  desk: DEFAULT_DESK,
  name: '',
  tag: {},
  // 들어오면 모두 광장에서 시작한다
  floor: 0,
  arrivedVia: null,
  traveling: null,
  visitCafe: null,
  wakeAt: null,
  away: false,
  spectator: false,
  locked: false,
  myBubble: null,
  typing: false,
  act: null,
  seatId: null,
  nearSeatId: null,
  zone: null,
  player: { col: 0, row: 0 },
  pos: { col: 0, row: 0, facing: 'pr', angle: Math.PI / 2, pose: 'stand' },
}));

/** React → 씬 일회성 명령 ('sit': 근처 자리에 앉기, 'goSeat': 가장 가까운 빈자리로 가서 앉기) */
export const gameEvents = new Phaser.Events.EventEmitter();
