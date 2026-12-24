import type { Facing, Seat, WorldMap } from './types';

/**
 * 카페 디오라마 (앞벽을 뗀 방). col+ = 화면 오른쪽 아래, row+ = 왼쪽 아래.
 * 뒷벽 두 개: col=0 쪽(창문), row=0 쪽(카운터/책장).
 * 1층은 카페, 2층은 라운지. 앞쪽 칸막이에 난 계단으로 오르내린다.
 */

export interface Furniture {
  kind: 'counter' | 'bar' | 'table' | 'round' | 'sofa' | 'armchair' | 'coffeeTable' | 'plant' | 'floorLamp' | 'shelf' | 'bookcase' | 'credenza' | 'daybed' | 'beanbag' | 'tree' | 'bench' | 'streetLamp' | 'meetingTable' | 'sideboard' | 'tallPlant' | 'turntable';
  col: number;
  row: number;
  w: number;
  d: number;
  facing?: Facing;
}

/** 0: 광장(모든 반 공동), 1: 반 카페, 2: 2층 라운지, 3: 1층 옆 회의룸 */
export type Floor = 0 | 1 | 2 | 3;

/** 앉으면 작업이 시작되고 책상에 노트북이 놓이는 곳 (1층 카페, 회의룸) */
export function isWorkFloor(floor: number): boolean {
  return floor === 1 || floor === 3;
}

/**
 * 문: 이 벽 칸으로 걸어 들어가면 다른 곳으로 간다.
 * side 'col0' = 왼쪽 뒷벽(x=0, range 는 row), 'row0' = 오른쪽 뒷벽(y=0, range 는 col),
 * 'colEnd' = 오른쪽 앞 칸막이(x=cols, range 는 row)
 */
export interface Portal {
  side: 'col0' | 'row0' | 'colEnd';
  range: [number, number];
  to: Floor;
  /** 광장의 카페 문: 어느 반 카페인지 (그 반만 들어갈 수 있다) */
  cafe?: string;
  /** 문 위에 마우스를 올리면 보이는 이름 */
  label: string;
}

export interface CafeMap extends WorldMap {
  floor: Floor;
  kind: 'cafe' | 'lounge' | 'plaza' | 'meeting';
  /** 앉을 수 있는 가구(소파·벤치·데이베드) 칸: 지나다닐 수는 없고 앉으러 들어갈 때만 들어간다 */
  soft: boolean[][];
  /** 반별 색 테마 (지금은 4반 'navy'). 없으면 기본 카페 색 */
  theme?: 'navy';
  portals: Portal[];
  furniture: Furniture[];
  rugs: { col: number; row: number; w: number; d: number; color: number; border: number }[];
  /** 큰 테이블 위 스탠드 */
  deskLamps: { col: number; row: number }[];
  /** 왼쪽 벽 창문 (y 범위, 타일 단위) */
  windows: [number, number][];
  barista: { col: number; row: number } | null;
  /** 앞쪽 칸막이에 난 계단 입구 (이 칸들에서 앞으로 걸어가면 다른 층) */
  stairsGate: { cols: [number, number]; to: Floor; up: boolean };
  /** 왼쪽 벽에 그리는 문 (y 범위, 타일 단위) */
  door: [number, number] | null;
}

export const ZONE_NAMES: Record<string, string> = {
  window: '창가 바',
  table: '큰 테이블',
  duo: '2인석',
  sofa: '소파',
  lwindow: '2층 창가',
  ldesk: '2층 긴 책상',
  lduo: '2층 2인석',
  lsofa: '2층 소파',
  lbean: '2층 빈백',
  pbench: '광장 벤치',
  meet: '회의 테이블',
};

function grid<T>(rows: number, cols: number, v: T): T[][] {
  return Array.from({ length: rows }, () => Array<T>(cols).fill(v));
}

function builder(floor: Floor, cols: number, rows: number) {
  const blocked = grid(rows, cols, false);
  const furniture: Furniture[] = [];
  const seats: Seat[] = [];
  const block = (c: number, r: number, w = 1, d = 1) => {
    for (let y = r; y < r + d; y++) for (let x = c; x < c + w; x++) if (blocked[y]?.[x] !== undefined) blocked[y]![x] = true;
  };
  const soft = grid(rows, cols, false);
  const place = (f: Furniture, solid = true) => {
    furniture.push(f);
    if (solid) block(f.col, f.row, f.w, f.d);
    else for (let y = f.row; y < f.row + f.d; y++) for (let x = f.col; x < f.col + f.w; x++) if (soft[y]?.[x] !== undefined) soft[y]![x] = true;
  };
  const seat = (zone: string, col: number, row: number, facing: Facing, rest?: Seat['rest']) => {
    seats.push({ id: `${floor}-${zone}-${seats.length}`, zone, col, row, facing, rest });
  };
  return { blocked, soft, furniture, seats, block, place, seat, heights: grid(rows, cols, 0) };
}

/** 1층 오른쪽 칸막이의 회의룸 문 (row 범위, 5·6번 칸) */
export const MEETING_DOOR: [number, number] = [5.05, 6.95];

/** 1층 카페 (18 × 14). cafeId 가 4반이면 남색 테마 (구조는 그대로, 색만 다르게) */
export function buildCafe(cafeId?: string): CafeMap {
  const navy = cafeId === 'cafe-2-4';
  const cols = 18;
  const rows = 14;
  const b = builder(1, cols, rows);

  // 카운터 + 바리스타 (오른쪽 벽 앞)
  b.place({ kind: 'counter', col: 9, row: 1, w: 8, d: 1 });
  b.block(9, 0, 8, 1);
  // 낮은 진열장 (트로피·도자기·피규어)
  b.place({ kind: 'shelf', col: 2, row: 0, w: 5, d: 1 });

  // 창가 바 (왼쪽 벽 창문 앞)
  b.place({ kind: 'bar', col: 0, row: 2, w: 1, d: 9 });
  for (const r of [3, 5, 7, 9]) b.seat('window', 1, r, 'nc');

  // 큰 공용 테이블
  b.place({ kind: 'table', col: 6, row: 6, w: 6, d: 2 });
  for (let c = 6; c < 12; c++) {
    b.seat('table', c, 5, 'pr');
    b.seat('table', c, 8, 'nr');
  }

  // 2인석 (오른쪽 그룹 존). 문·계단 앞은 동선이라 비워 둔다
  for (const [c, r] of [[14, 5]] as const) {
    b.place({ kind: 'round', col: c, row: r, w: 1, d: 1 });
    b.seat('duo', c, r + 1, 'nr');
    b.seat('duo', c + 1, r, 'nc');
  }

  // 소파 코너
  // 소파는 카메라 쪽을 보게(앞모습이 보이게) 커피테이블 뒤에 둔다
  b.place({ kind: 'sofa', col: 13, row: 9, w: 3, d: 1, facing: 'pr' }, false);
  for (const c of [13, 14, 15]) b.seat('sofa', c, 9, 'pr');
  b.place({ kind: 'coffeeTable', col: 13, row: 10, w: 3, d: 1 });
  // 1인 소파는 커피테이블 건너편에서 소파를 마주 보게 (가구끼리 딱 붙지 않게)
  b.place({ kind: 'armchair', col: 14, row: 11, w: 1, d: 1, facing: 'nr' }, false);
  b.seat('sofa', 14, 11, 'nr');

  // 식물은 모서리에만: 창가 안쪽 구석, 진열장 옆, 카운터 끝, 소파 뒤 구석
  for (const [c, r] of [
    [1, 1],
    [7, 0],
    [17, 3],
    [17, 8],
  ] as const) b.place({ kind: 'plant', col: c, row: r, w: 1, d: 1 });
  b.place({ kind: 'floorLamp', col: 12, row: 9, w: 1, d: 1 }); // 소파 왼쪽 팔걸이 옆
  // LP 턴테이블: 카운터 왼쪽 끝 옆 (진열장 앞 통로 끝이라 길을 막지 않는다). 누르면 음악 신청
  b.place({ kind: 'turntable', col: 8, row: 1, w: 1, d: 1 });
  b.block(8, 0); // 뒤쪽 한 칸은 화분·카운터·턴테이블에 갇히니 막아 둔다

  return {
    floor: 1,
    kind: 'cafe',
    theme: navy ? 'navy' : undefined,
    cols,
    rows,
    blocked: b.blocked,
    soft: b.soft,
    heights: b.heights,
    seats: b.seats,
    furniture: b.furniture,
    rugs: navy
      ? [
          { col: 5, row: 4, w: 8, d: 6, color: 0x5d6e8c, border: 0x3b4660 },
          { col: 12, row: 9, w: 5, d: 4, color: 0x6a788f, border: 0x454e63 },
        ]
      : [
          { col: 5, row: 4, w: 8, d: 6, color: 0xd6b08a, border: 0xa8744a },
          { col: 12, row: 9, w: 5, d: 4, color: 0xc9b49a, border: 0x8f7458 },
        ],
    deskLamps: [
      { col: 7, row: 6 },
      { col: 10, row: 7 },
    ],
    windows: [
      [2.3, 5.7],
      [6.3, 9.7],
    ],
    barista: { col: 12.5, row: 0.5 },
    stairsGate: { cols: [6, 7], to: 2, up: true },
    door: [11.75, 13.15],
    portals: [
      { side: 'col0', range: [11.75, 13.15], to: 0, label: '광장으로' },
      // 오른쪽 앞 칸막이에 낸 문 (식물 (17,3) 아래, 2인석 오른쪽): 회의룸으로
      { side: 'colEnd', range: MEETING_DOOR, to: 3, label: '회의룸' },
    ],
    spawn: { col: 9, row: 11 },
  };
}

/** 2층 라운지 (16 × 12): 책장 벽, 창가, 긴 책상, 소파 */
export function buildLounge(): CafeMap {
  const cols = 16;
  const rows = 12;
  const b = builder(2, cols, rows);

  // 오른쪽 벽: 책장 - 그림 + 낮은 장(레코드 플레이어) - 책장
  b.place({ kind: 'bookcase', col: 2, row: 0, w: 3, d: 1 });
  b.place({ kind: 'credenza', col: 6, row: 0, w: 4, d: 1 });
  b.place({ kind: 'bookcase', col: 11, row: 0, w: 3, d: 1 });

  // 창가 바
  b.place({ kind: 'bar', col: 0, row: 2, w: 1, d: 7 });
  for (const r of [3, 5, 7]) b.seat('lwindow', 1, r, 'nc');

  // 긴 책상
  b.place({ kind: 'table', col: 5, row: 4, w: 5, d: 2 });
  for (let c = 5; c < 10; c++) {
    b.seat('ldesk', c, 3, 'pr');
    b.seat('ldesk', c, 6, 'nr');
  }

  // 2인석
  b.place({ kind: 'round', col: 12, row: 4, w: 1, d: 1 });
  b.seat('lduo', 12, 5, 'nr');
  b.seat('lduo', 13, 4, 'nc');

  // 긴 소파(데이베드): 누워서 잔다. 자리는 가운데 칸, 머리는 +col 쪽
  b.place({ kind: 'daybed', col: 10, row: 9, w: 3, d: 1 }, false);
  b.block(10, 9);
  b.block(12, 9);
  b.seat('lsofa', 11, 9, 'pc', 'lie');
  // 빈백: 푹 기대서 존다
  b.place({ kind: 'beanbag', col: 13, row: 7, w: 1, d: 1, facing: 'nc' }, false);
  b.seat('lbean', 13, 7, 'nc', 'lean');
  b.place({ kind: 'beanbag', col: 14, row: 9, w: 1, d: 1, facing: 'nr' }, false);
  b.seat('lbean', 14, 9, 'nr', 'lean');

  for (const [c, r] of [
    [1, 1],
    [15, 2],
  ] as const) b.place({ kind: 'plant', col: c, row: r, w: 1, d: 1 });
  b.place({ kind: 'floorLamp', col: 15, row: 10, w: 1, d: 1 });

  return {
    floor: 2,
    kind: 'lounge',
    cols,
    rows,
    blocked: b.blocked,
    soft: b.soft,
    heights: b.heights,
    seats: b.seats,
    furniture: b.furniture,
    rugs: [{ col: 9, row: 7, w: 7, d: 4, color: 0xc9b49a, border: 0x8f7458 }],
    deskLamps: [
      { col: 6, row: 4 },
      { col: 8, row: 5 },
      { col: 12, row: 4 },
    ],
    windows: [
      [2.3, 5.7],
      [6.3, 9.7],
    ],
    barista: null,
    stairsGate: { cols: [6, 7], to: 1, up: false },
    door: null,
    portals: [],
    spawn: { col: 6.5, row: 10.5 },
  };
}

/** 광장의 카페 건물 넷: 오른쪽 뒷벽에 1·2반, 왼쪽 뒷벽에 3·4반. 문 위치는 칸 단위 */
export const PLAZA_CAFES: { cafe: string; short: string; side: 'col0' | 'row0'; span: [number, number]; door: [number, number] }[] = [
  { cafe: 'cafe-2-1', short: '1반', side: 'row0', span: [1.5, 9.5], door: [4.9, 6.3] },
  { cafe: 'cafe-2-2', short: '2반', side: 'row0', span: [12.5, 20.5], door: [15.9, 17.3] },
  { cafe: 'cafe-2-3', short: '3반', side: 'col0', span: [1.5, 8.5], door: [4.4, 5.8] },
  { cafe: 'cafe-2-4', short: '4반', side: 'col0', span: [10.5, 16.5], door: [12.9, 14.3] },
];

/** 광장 (22 × 18): 반 카페 넷이 둘러싸고, 가운데 크리스마스 트리 + 벤치 + 가로등. 모든 반이 같이 쓴다 */
export function buildPlaza(): CafeMap {
  const cols = 22;
  const rows = 18;
  const b = builder(0, cols, rows);

  // 크리스마스 트리 (3×3)
  b.place({ kind: 'tree', col: 10, row: 8, w: 3, d: 3 });
  // 트리를 둘러싼 벤치: 앉아서 트리를 바라본다 (작업은 안 됨)
  b.place({ kind: 'bench', col: 10, row: 5, w: 3, d: 1, facing: 'pr' }, false);
  for (const c of [10, 11, 12]) b.seat('pbench', c, 5, 'pr');
  // 아래·오른쪽 벤치도 화면 쪽(거리)을 보고 앉는다. 트리 쪽을 보면 등받이가 몸을 가려 머리만 보인다
  b.place({ kind: 'bench', col: 10, row: 13, w: 3, d: 1, facing: 'pr' }, false);
  for (const c of [10, 11, 12]) b.seat('pbench', c, 13, 'pr');
  b.place({ kind: 'bench', col: 7, row: 8, w: 1, d: 3, facing: 'pc' }, false);
  for (const r of [8, 9, 10]) b.seat('pbench', 7, r, 'pc');
  b.place({ kind: 'bench', col: 15, row: 8, w: 1, d: 3, facing: 'pc' }, false);
  for (const r of [8, 9, 10]) b.seat('pbench', 15, r, 'pc');
  // LP 턴테이블: 트리 오른쪽 위 (벤치·문으로 가는 길에서 비켜서). 누르면 음악 신청
  b.place({ kind: 'turntable', col: 14, row: 6, w: 1, d: 1 });
  // 가로등
  for (const [c, r] of [
    [6, 4],
    [16, 4],
    [6, 14],
    [16, 14],
  ] as const)
    b.place({ kind: 'streetLamp', col: c, row: r, w: 1, d: 1 });
  // 건물 사이 화분
  for (const [c, r] of [
    [11, 0],
    [0, 9],
    [21, 0],
    [0, 17],
  ] as const)
    b.place({ kind: 'plant', col: c, row: r, w: 1, d: 1 });

  const portals: Portal[] = PLAZA_CAFES.map((p) => ({ side: p.side, range: p.door, to: 1, cafe: p.cafe, label: `${p.short} 카페` }));
  return {
    floor: 0,
    kind: 'plaza',
    cols,
    rows,
    blocked: b.blocked,
    soft: b.soft,
    heights: b.heights,
    seats: b.seats,
    furniture: b.furniture,
    rugs: [],
    deskLamps: [],
    windows: [],
    barista: null,
    // 광장엔 계단이 없다 (맵 밖으로 두어 쓰이지 않게)
    stairsGate: { cols: [-9, -8], to: 1, up: false },
    door: null,
    portals,
    spawn: { col: 11, row: 15 },
  };
}

/** 회의룸 (12 × 9): 긴 회의 테이블, 벽 스크린, 화이트보드, 펜던트 조명. 1층 카페 오른쪽 문으로 이어진다 */
export function buildMeeting(): CafeMap {
  const cols = 12;
  const rows = 9;
  const b = builder(3, cols, rows);

  // 오른쪽 뒷벽: 스크린 아래 낮은 장(커피 포트), 화이트보드 옆 키 큰 화분
  b.place({ kind: 'sideboard', col: 3, row: 0, w: 4, d: 1 });
  b.place({ kind: 'tallPlant', col: 0, row: 0, w: 1, d: 1 });
  b.place({ kind: 'tallPlant', col: 11, row: 0, w: 1, d: 1 });

  // 긴 회의 테이블 (5 × 2) + 양쪽 의자 10개. 자리 앞 칸이 테이블이라 카페 큰 테이블과 똑같이 앉아서 작업한다
  b.place({ kind: 'meetingTable', col: 3, row: 4, w: 5, d: 2 });
  for (let c = 3; c < 8; c++) {
    b.seat('meet', c, 3, 'pr');
    b.seat('meet', c, 6, 'nr');
  }

  // 구석 화분
  for (const [c, r] of [
    [11, 8],
    [0, 8],
  ] as const) b.place({ kind: 'plant', col: c, row: r, w: 1, d: 1 });

  return {
    floor: 3,
    kind: 'meeting',
    cols,
    rows,
    blocked: b.blocked,
    soft: b.soft,
    heights: b.heights,
    seats: b.seats,
    furniture: b.furniture,
    rugs: [{ col: 2, row: 2, w: 7, d: 6, color: 0x5d6f86, border: 0x3e4c60 }],
    deskLamps: [],
    windows: [[1.4, 4.6]],
    barista: null,
    // 계단 없음 (맵 밖으로 두어 쓰이지 않게)
    stairsGate: { cols: [-9, -8], to: 1, up: true },
    door: [6.1, 7.5],
    portals: [{ side: 'col0', range: [6.1, 7.5], to: 1, label: '카페로' }],
    spawn: { col: 5.5, row: 7.5 },
  };
}

/** 구워 둔 그림(바닥·벽) 이름: 층마다, 반 테마가 있으면 테마마다 따로 (4반 남색이 다른 반 카페에 남지 않게) */
export const sceneKey = (map: CafeMap) => `${map.floor}${map.theme ? '-' + map.theme : ''}`;

export function buildFloor(floor: Floor, cafeId?: string): CafeMap {
  return floor === 0 ? buildPlaza() : floor === 2 ? buildLounge() : floor === 3 ? buildMeeting() : buildCafe(cafeId);
}
