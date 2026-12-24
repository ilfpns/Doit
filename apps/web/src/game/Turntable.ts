import Phaser from 'phaser';
import { UNIT, boxPolys, depthOf, fillPolys, project, type Poly, type Pt } from './iso';
import type { CafeMap, Furniture } from './world/cafe';
import { isSpinning, useMusicStore } from '../stores/music';

/**
 * LP 턴테이블 (1층 카페·광장). 나무 장 + 턴테이블 + 검은 판 + 톤암.
 * 장과 판은 renderCafe / renderPlaza 가 turntablePolys 로 구워 두고,
 * 여기서는 도는 판의 반사광·라벨 무늬와 톤암, 떠오르는 음표만 그린다 (소리가 날 때만, 화면에 보일 때만, 초당 20번).
 * 누르면 음악 신청 창 (Interactions 클릭 훅 → gameEvents 'openMusic').
 */

const U = UNIT;
const P = (x: number, y: number, z = 0): Pt => [x - y, (x + y) / 2 - z];
const box = (out: Poly[], x: number, y: number, z: number, w: number, d: number, h: number, color: number, faces?: Parameters<typeof boxPolys>[7]) =>
  out.push(...boxPolys(x, y, z, w, d, h, color, faces));

// 칸 안 좌표 (월드 유닛, 칸 원점 기준)
const TOP = 24.5; // 장 윗판 위
const DECK = TOP + 3; // 턴테이블 판 위
const REC_Z = DECK + 1.8; // LP 윗면
const CX = 15;
const CY = 15.5;
const REC_R = 8.4;
/** 톤암 축 */
const PIVOT: [number, number] = [25.2, 7.6];
const ARM_LEN = 13.6;
/** 톤암 각도 (라디안, +x 기준): 쉬는 중엔 판 밖 오른쪽, 틀면 판 위로 */
const ARM_REST = Math.PI / 2 + 0.06;
const ARM_PLAY = Math.PI / 2 + 0.44;
const FRAME_MS = 50;
const RPM = 33;

/** 원(타원으로 보임) 다각형 */
function disk(ox: number, oy: number, r: number, z: number, n = 20): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push(P(ox + CX + Math.cos(t) * r, oy + CY + Math.sin(t) * r, z));
  }
  return pts;
}

/** 판 위 부채꼴 띠 (r0~r1, a~a+w) */
function sector(ox: number, oy: number, r0: number, r1: number, a: number, w: number, z: number): Pt[] {
  const pts: Pt[] = [];
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const t = a + (w * i) / n;
    pts.push(P(ox + CX + Math.cos(t) * r1, oy + CY + Math.sin(t) * r1, z));
  }
  for (let i = n; i >= 0; i--) {
    const t = a + (w * i) / n;
    pts.push(P(ox + CX + Math.cos(t) * r0, oy + CY + Math.sin(t) * r0, z));
  }
  return pts;
}

/** 구워 둘 부분: 장(LP 꽂이), 윗판, 턴테이블 판, LP, 톤암 받침. snow 면 광장용 눈 */
export function turntablePolys(f: Furniture, snow = false): Poly[] {
  const p: Poly[] = [];
  const x = f.col * U;
  const y = f.row * U;
  // 받침 + 몸통 + 윗판
  box(p, x + 4, y + 4, 0, 24, 24, 3, 0x3a2c26);
  box(p, x + 3, y + 3, 3, 26, 26, 19, 0x8a5a38);
  box(p, x + 2.5, y + 2.5, 22, 27, 27, 2.5, 0xa8784e);
  // 앞면(+y) 칸: 꽂아 둔 LP 들과 세워 둔 재킷 하나
  const fy = y + 29.15;
  p.push({ color: 0x2a1d15, pts: [P(x + 5.5, fy, 5.5), P(x + 26.5, fy, 5.5), P(x + 26.5, fy, 19.5), P(x + 5.5, fy, 19.5)] });
  const spines = [0x2c4a7a, 0xe8dcc6, 0xb5483a, 0x1c1a20, 0xd9a13b, 0x3e5a48, 0xc77a8a];
  spines.forEach((c, i) => {
    const sx = x + 6.3 + i * 1.9;
    const h = 11 + ((i * 5) % 3);
    p.push({ color: c, pts: [P(sx, fy + 0.05, 6), P(sx + 1.5, fy + 0.05, 6), P(sx + 1.5, fy + 0.05, 6 + h), P(sx, fy + 0.05, 6 + h)] });
  });
  p.push({ color: 0xd9a13b, pts: [P(x + 19.8, fy + 0.1, 6), P(x + 26, fy + 0.1, 6), P(x + 26, fy + 0.1, 18.6), P(x + 19.8, fy + 0.1, 18.6)] });
  p.push({ color: 0x2c4a7a, pts: [P(x + 21, fy + 0.15, 9), P(x + 24.8, fy + 0.15, 9), P(x + 24.8, fy + 0.15, 15.4), P(x + 21, fy + 0.15, 15.4)] });
  // 오른쪽 면 놋쇠 손잡이
  box(p, x + 29.1, y + 14, 11, 0.6, 4, 2, 0xd9a95b, { top: false, left: false });
  // 턴테이블 몸체
  box(p, x + 5, y + 5, TOP, 22, 22, 3, 0x2c2530);
  box(p, x + 6.5, y + 23.4, DECK, 2, 2, 0.6, 0xffcf7a); // 전원 불빛
  // 회전판(은색) 두께 → LP
  p.push({ color: 0x6f6e76, pts: disk(x, y, 9.2, DECK) });
  p.push({ color: 0xb9b8bf, pts: disk(x, y, 9.2, DECK + 1.2) });
  p.push({ color: 0x15121a, pts: disk(x, y, REC_R, REC_Z) });
  p.push({ color: 0x241f29, pts: disk(x, y, 7.2, REC_Z) });
  p.push({ color: 0x15121a, pts: disk(x, y, 6.4, REC_Z) });
  p.push({ color: 0x221d27, pts: disk(x, y, 5, REC_Z) });
  p.push({ color: 0x15121a, pts: disk(x, y, 4.2, REC_Z) });
  p.push({ color: 0xd8433a, pts: disk(x, y, 3, REC_Z, 14) });
  // 톤암 받침
  box(p, x + PIVOT[0] - 1.8, y + PIVOT[1] - 1.8, DECK, 3.6, 3.6, 2.4, 0x9a9ca2);
  // 속도 손잡이
  box(p, x + 23.5, y + 21.5, DECK, 2.2, 2.2, 1.4, 0x9a9ca2);
  if (snow) {
    box(p, x + 2.5, y + 2.5, TOP, 27, 2.5, 0.8, 0xeef3f6, { left: false, right: false });
    box(p, x + 2.5, y + 2.5, TOP, 2.5, 27, 0.8, 0xeef3f6, { left: false, right: false });
  }
  return p;
}

/** 음표 텍스처 (8분음표, 흰색 → 색을 입혀 쓴다) */
function noteTexture(scene: Phaser.Scene) {
  if (scene.textures.exists('musicNote')) return;
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.fillStyle(0xffffff, 1);
  g.fillRect(0, 7, 4, 3); // 머리
  g.fillRect(3, 0, 1, 8); // 기둥
  g.fillRect(4, 0, 2, 1); // 꼬리
  g.fillRect(5, 1, 1, 2);
  g.fillRect(6, 3, 1, 1);
  g.generateTexture('musicNote', 7, 10);
  g.destroy();
}

export class Turntable {
  private g: Phaser.GameObjects.Graphics;
  private notes: Phaser.GameObjects.Particles.ParticleEmitter;
  private hit: Phaser.Geom.Polygon;
  private angle = 0;
  private arm = ARM_REST;
  private spinning = false;
  private last = 0;
  private drawn = false;
  /** 마우스를 올렸을 때 이름표를 띄울 곳 */
  readonly top: Phaser.Math.Vector2;
  private ox: number;
  private oy: number;

  constructor(
    private scene: Phaser.Scene,
    f: Furniture,
  ) {
    this.ox = f.col * U;
    this.oy = f.row * U;
    this.g = scene.add.graphics().setDepth(depthOf(f.col + 0.5, f.row + 0.5) + 1);
    const { ox, oy } = this;
    this.top = project(ox + 16, oy + 16, 46);
    // 클릭 영역: 장 + 턴테이블 실루엣 (육각형)
    const h = REC_Z + 4;
    const pts = [P(ox + 2.5, oy + 2.5, h), P(ox + 29.5, oy + 2.5, h), P(ox + 29.5, oy + 2.5, 0), P(ox + 29.5, oy + 29.5, 0), P(ox + 2.5, oy + 29.5, 0), P(ox + 2.5, oy + 29.5, h)];
    this.hit = new Phaser.Geom.Polygon(pts.map(([px, py]) => new Phaser.Geom.Point(px, py)));

    noteTexture(scene);
    const [nx, ny] = P(ox + CX, oy + CY, REC_Z + 6);
    this.notes = scene.add
      .particles(nx, ny, 'musicNote', {
        lifespan: 2600,
        speedY: { min: -16, max: -9 },
        speedX: { min: -7, max: 7 },
        scale: { min: 0.8, max: 1.1 },
        alpha: { start: 0.95, end: 0 },
        frequency: 700,
        tint: [0xffcf7a, 0xff9a52, 0xf6ead8, 0x9fd8ff],
        emitting: false,
      })
      .setDepth(1e5);

    this.setSpinning(isSpinning(useMusicStore.getState()));
    const off = useMusicStore.subscribe((s) => this.setSpinning(isSpinning(s)));
    const tick = (time: number) => this.update(time);
    scene.events.on(Phaser.Scenes.Events.UPDATE, tick);
    const cleanup = () => {
      off();
      scene.events.off(Phaser.Scenes.Events.UPDATE, tick);
    };
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
    scene.events.once(Phaser.Scenes.Events.DESTROY, cleanup);
  }

  /** 1층 카페·광장에 턴테이블이 있으면 만든다 */
  static create(scene: Phaser.Scene, map: CafeMap) {
    const f = map.furniture.find((k) => k.kind === 'turntable');
    return f ? new Turntable(scene, f) : null;
  }

  contains(wx: number, wy: number) {
    return Phaser.Geom.Polygon.Contains(this.hit, wx, wy);
  }

  private setSpinning(on: boolean) {
    if (on === this.spinning) return;
    this.spinning = on;
    this.notes.emitting = on;
    this.drawn = false;
  }

  private update(time: number) {
    const armTarget = this.spinning ? ARM_PLAY : ARM_REST;
    const settled = Math.abs(this.arm - armTarget) < 0.001;
    // 멈춰 있고 톤암도 제자리면 다시 그릴 게 없다
    if (settled && !this.spinning && this.drawn) return;
    if (time - this.last < FRAME_MS) return;
    const dt = Math.min(0.2, (time - (this.last || time)) / 1000);
    this.last = time;
    // 화면 밖이면 각도만 돌리고 그리지 않는다
    const view = this.scene.cameras.main.worldView;
    if (this.drawn && !view.contains(this.top.x, this.top.y + 20)) {
      if (this.spinning) this.angle += dt * (RPM / 60) * Math.PI * 2;
      return;
    }
    if (this.spinning) this.angle = (this.angle + dt * (RPM / 60) * Math.PI * 2) % (Math.PI * 2);
    this.arm += Phaser.Math.Clamp(armTarget - this.arm, -dt * 1.2, dt * 1.2);
    this.draw();
    this.drawn = true;
  }

  private draw() {
    const { ox, oy, angle: a } = this;
    const z = REC_Z + 0.05;
    const p: Poly[] = [];
    // 판 반사광 두 줄기 (마주 보게) + 라벨 무늬: 돌아가는 게 보인다
    p.push({ color: 0xffffff, alpha: 0.13, pts: sector(ox, oy, 4.4, 8.2, a, 0.42, z) });
    p.push({ color: 0xffffff, alpha: 0.08, pts: sector(ox, oy, 4.4, 8.2, a + Math.PI, 0.3, z) });
    p.push({ color: 0xffe2b0, pts: sector(ox, oy, 1.2, 2.6, a + 0.9, 0.9, z + 0.05) });
    // 톤암: 받침 위 축에서 판 쪽으로
    const [px, py] = PIVOT;
    const ex = px + Math.cos(this.arm) * ARM_LEN;
    const ey = py + Math.sin(this.arm) * ARM_LEN;
    const nx = -Math.sin(this.arm) * 0.6;
    const ny = Math.cos(this.arm) * 0.6;
    const az = DECK + 3.4;
    p.push({ color: 0xd9d8de, pts: [P(ox + px + nx, oy + py + ny, az), P(ox + ex + nx, oy + ey + ny, az - 1), P(ox + ex - nx, oy + ey - ny, az - 1), P(ox + px - nx, oy + py - ny, az)] });
    p.push(...boxPolys(ox + ex - 1.3, oy + ey - 1.3, az - 2.2, 2.6, 2.6, 1.4, 0x2c2530));
    p.push(...boxPolys(ox + px - 1, oy + py - 1, DECK + 2.4, 2, 2, 1.6, 0xd9d8de));
    // 반대쪽 추
    p.push(...boxPolys(ox + px - Math.cos(this.arm) * 3 - 1.2, oy + py - Math.sin(this.arm) * 3 - 1.2, az - 0.6, 2.4, 2.4, 1.8, 0x6f6e76));
    this.g.clear();
    fillPolys(this.g, p);
  }
}
