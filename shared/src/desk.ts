/** 앉으면 책상에 생기는 소품(노트북·음료·꾸미기 소품) 종류. 서버 검증과 클라이언트 그리기가 같이 쓴다. */
import { isMenuId, type MenuId } from './cafeMenu';

export const LAPTOPS = [
  { id: 'silver', label: '실버 알루미늄' },
  { id: 'spacegray', label: '스페이스 그레이' },
  { id: 'blackred', label: '블랙 레드 포인트' },
  { id: 'graphite', label: '그라파이트 슬림' },
  { id: 'white2in1', label: '화이트 투인원' },
  { id: 'gaming', label: '게이밍 RGB' },
  { id: 'mint', label: '파스텔 민트' },
] as const;

export const DRINKS = [
  { id: 'icedAmericano', label: '아이스 아메리카노' },
  { id: 'latte', label: '따뜻한 라떼' },
  { id: 'chocoLatte', label: '초코라떼' },
  { id: 'strawberrySmoothie', label: '딸기 스무디' },
  { id: 'greenTeaLatte', label: '녹차 라떼' },
  { id: 'lemonade', label: '레몬에이드' },
  { id: 'bubbleTea', label: '버블티' },
] as const;

/** 코인으로 사는 책상 꾸미기 소품. 한 번 사면 계속 쓰고(users.deskOwned), 하나를 골라 노트북 옆에 둔다 */
export const DECOS = [
  { id: 'plant', label: '작은 화분', price: 50 },
  { id: 'calendar', label: '탁상 달력', price: 60 },
  { id: 'books', label: '책 더미', price: 80 },
  { id: 'lamp', label: '스탠드', price: 120 },
  { id: 'figure', label: '피규어', price: 150 },
  { id: 'catDoll', label: '고양이 인형', price: 180 },
  { id: 'rgbKeyboard', label: 'RGB 키보드', price: 220 },
  { id: 'monitor', label: '듀얼 모니터', price: 300 },
] as const;

export type LaptopId = (typeof LAPTOPS)[number]['id'];
export type DrinkId = (typeof DRINKS)[number]['id'];
export type DecoId = (typeof DECOS)[number]['id'];

export interface Desk {
  laptop: LaptopId;
  drink: DrinkId;
  /** 꾸미기 소품 (없으면 안 놓음) */
  deco?: DecoId;
  /** 카페에서 주문한 메뉴: 효과가 남아 있는 동안 음료 자리에 대신 놓인다 (presence 로만 보냄, 저장 안 함) */
  treat?: MenuId;
}

export const DEFAULT_DESK: Desk = { laptop: 'silver', drink: 'icedAmericano' };

export const isLaptopId = (v: unknown): v is LaptopId => typeof v === 'string' && LAPTOPS.some((l) => l.id === v);
export const isDrinkId = (v: unknown): v is DrinkId => typeof v === 'string' && DRINKS.some((d) => d.id === v);
export const isDecoId = (v: unknown): v is DecoId => typeof v === 'string' && DECOS.some((d) => d.id === v);
export const decoPrice = (id: DecoId): number => DECOS.find((d) => d.id === id)!.price;

/** 저장된 값이 없거나 모르는 id면 기본값으로 (옛 클라이언트, 손상된 값) */
export function normalizeDesk(v: unknown): Desk {
  const o = (v && typeof v === 'object' ? v : {}) as { laptop?: unknown; drink?: unknown; deco?: unknown; treat?: unknown };
  const d: Desk = {
    laptop: isLaptopId(o.laptop) ? o.laptop : DEFAULT_DESK.laptop,
    drink: isDrinkId(o.drink) ? o.drink : DEFAULT_DESK.drink,
  };
  if (isDecoId(o.deco)) d.deco = o.deco;
  if (isMenuId(o.treat)) d.treat = o.treat;
  return d;
}
