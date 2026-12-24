import type { Category, Stat } from './subjects';
import type { Appearance } from './avatar';
import type { Slot } from './items';
import type { SessionStatus } from './session';
import type { DecoId, DrinkId, LaptopId } from './desk';
import type { MenuId } from './cafeMenu';

import type { CafeId } from './cafes';
import type { UpgradeId } from './fund';
import type { FireworkKind } from './fireworks';
import type { CatGoodsItem } from './catgoods';


/** Cloud Functions callable 요청/응답 타입. 클라이언트와 서버가 같이 쓴다. */
export interface Api {
  /**
   * 새 프로필 만들기 또는 이름 바꾸기. 닉네임·외형은 다른 사람과 겹치면 already-exists.
   * 새 사람은 반이 없다 (광장만). 반은 어드민이 setUserClass 로 정한다
   */
  createProfile: { req: { name: string; appearance?: Appearance }; res: { ok: true } };
  /** 외형 바꾸기 (실제로 바뀌면 APPEARANCE_CHANGE_COST 코인). 다른 사람과 6가지가 모두 같으면 already-exists */
  updateAppearance: { req: { appearance: Appearance }; res: { ok: true } };
  /** 반(카페) 고르기·바꾸기. 예전 반 멤버에서 빠지고 새 반 멤버가 된다 */
  /** 어드민만: 누구를 어느 반에 넣을지 (null 이면 반 없음 = 광장만) */
  setUserClass: { req: { uid: string; classId: CafeId | null }; res: { ok: true } };
  /** 어드민만: 중복 가입 등 계정 하나를 지운다 (작업 기록은 남김) */
  deleteUserAccount: { req: { uid: string }; res: { ok: true } };
  startSession: { req: { category: Category; title: string }; res: { sessionId: string } };
  heartbeat: { req: { sessionId: string }; res: HeartbeatRes };
  pauseSession: { req: { sessionId: string }; res: HeartbeatRes };
  resumeSession: { req: { sessionId: string }; res: { ok: true } };
  confirmFocus: { req: { sessionId: string }; res: { ok: true } };
  endSession: { req: { sessionId: string }; res: SessionSummary };
  allocateStat: { req: { stat: Stat; points: number }; res: { ok: true } };
  buyItem: { req: { itemId: string }; res: { ok: true } };
  equipItem: { req: { slot: Slot; itemId: string | null }; res: { ok: true } };
  /** 앉을 때 책상에 놓이는 노트북·음료·꾸미기 소품 고르기 (소품은 산 것만, null/생략이면 안 놓음) */
  setDesk: { req: { laptop: LaptopId; drink: DrinkId; deco?: DecoId | null }; res: { ok: true } };
  /** 방 음악에 유튜브 곡 신청 (SONG_COST 코인). 지금 나오는 곡이 없으면 바로 튼다. position 은 대기열 순서 (0 = 바로 재생) */
  requestSong: { req: { room: string; url: string }; res: { ok: true; position: number } };
  /** 지금 곡(key)이 끝났다: 다음 곡으로. 여러 사람이 같이 불러도 한 번만 넘어간다 */
  nextSong: { req: { room: string; key: string }; res: { advanced: boolean } };
  /** 지금 곡(key) 넘기기 투표. 방 사람 절반이 찬성하면(어드민은 바로) 넘어간다 */
  skipSong: { req: { room: string; key: string }; res: { votes: number; needed: number; skipped: boolean } };
  /** 카페 메뉴 주문 (코인). XP 보너스가 until(ms) 까지. 같은 메뉴는 시간 연장, 다른 메뉴는 교체 */
  orderMenu: { req: { itemId: MenuId }; res: { until: number } };
  /** 책상 꾸미기 소품 사기 (한 번만) */
  buyDeco: { req: { decoId: DecoId }; res: { ok: true } };
  /** 이름 색·이름표 테두리·칭호 사기 (한 번만) */
  buyTag: { req: { id: string }; res: { ok: true } };
  /** 이름표 고르기 (산 것만, null 이면 기본) */
  setTag: { req: { color: string | null; frame: string | null; title: string | null }; res: { ok: true } };
  /** 우리 반 공동 기금에 코인 넣기 (FUND_MIN~FUND_MAX). unlocked 는 이번에 새로 열린 장식 */
  donateFund: { req: { amount: number }; res: { fund: number; unlocked: UpgradeId[] } };
  /** 광장 하늘에 폭죽 (광장에 있을 때만, 한 사람 10초에 한 번) */
  launchFirework: { req: { kind: FireworkKind }; res: { ok: true } };
  /** 츄르 값 내기: 내가 잡은 츄르 잠금(at)이 아직 내 것이면 코인을 받고 잠금에 paidAt 을 적는다 (그때부터 다 같이 먹는 모습) */
  payChuru: { req: { room: string; catId: string; at: number }; res: { ok: true } };
  /** 고양이 방석·옷 사 주기 (그 반 카페에 있는 사람) */
  buyCatGoods: { req: { room: string; catId: string; item: CatGoodsItem }; res: { ok: true } };
}

export interface HeartbeatRes {
  status: SessionStatus;
  validSec: number;
  todaySec: number;
  focusCheckDue: boolean;
}

export type ApiName = keyof Api;

export interface SessionSummary {
  validSec: number;
  xpGained: number;
  coinsGained: number;
  levelUps: number;
}
