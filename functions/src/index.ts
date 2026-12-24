import './init';
import { onCall } from 'firebase-functions/v2/https';
import { levelFromXp } from '@doit/shared';

export { createProfile, updateAppearance, allocateStat, setDesk } from './profile';
export { deleteUserAccount, setUserClass } from './classes';
export { buyItem, equipItem } from './shop';
export { pruneChat } from './chat';
export { billingGuard } from './billing';
export { requestSong, nextSong, skipSong } from './music';
export { orderMenu, buyDeco, buyTag, setTag } from './spend';
export { donateFund } from './fund';
export { launchFirework } from './fireworks';
export { payChuru, buyCatGoods } from './cats';
export {
  startSession,
  heartbeat,
  pauseSession,
  resumeSession,
  confirmFocus,
  endSession,
  closeStaleSessions,
  pauseOnLeave,
} from './sessions';

/** 연결 확인용. 로그인 여부와 shared 패키지 번들링을 같이 검증한다. */
export const ping = onCall((req) => {
  return {
    ok: true,
    uid: req.auth?.uid ?? null,
    serverTime: Date.now(),
    sampleLevel: levelFromXp(150).level,
  };
});
