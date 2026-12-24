import Phaser from 'phaser';
import { UNIT, boxPolys, depthOf, fillPolys, project, shade } from './iso';
import { quantizeAngle } from './avatar/model';
import { catPolys, type CatKind, type CatPose } from './avatar/cat';
import { findPath } from './path';
import type { CafeMap } from './world/cafe';
import { STEP_HEIGHT } from './world/types';
import { CHURU_COOLDOWN_MS, CHURU_REACT_MS, topFans, type CatGoodsDoc, type OutfitId } from '@doit/shared';
import { useCatGoodsStore } from '../stores/spend';

/** 고양이가 평소에 돌아다니는 범위 (층별). 자리·막힌 칸은 빼고 고른다 */
export interface CatDef {
  id: string;
  kind: CatKind;
  name: string;
  floor: 1 | 2;
  area: { c0: number; r0: number; c1: number; r1: number };
}

export const CATS: CatDef[] = [
  // 1층: 창가 바와 수조 진열장 사이 빈 바닥
  { id: 'cat-calico', kind: 'calico', name: '치즈', floor: 1, area: { c0: 2, r0: 1, c1: 8, r1: 3 } },
  // 2층 둘은 같은 구역(긴 책상 앞 ~ 소파 앞)을 함께 쓴다
  { id: 'cat-ragdoll', kind: 'ragdoll', name: '구름', floor: 2, area: { c0: 1, r0: 7, c1: 15, r1: 8 } },
  { id: 'cat-tabby', kind: 'tabby', name: '고등어', floor: 2, area: { c0: 1, r0: 7, c1: 15, r1: 8 } },
];

/** 2층 짝: 한 마리는 꼭 자고 한 마리는 꼭 깨어 있다. 이 시간마다 누가 잘지 다시 정한다 (모두 같은 시각 기준) */
const PAIR = ['cat-ragdoll', 'cat-tabby'];
const ROLE_MS = 20 * 60_000;
/** 한 구간: 이 사이에 한 번 어딘가로 걸어가고 나머지는 앉아 있는다 */
const SEG_MS = 24_000;
const SPEED = 1.1; // 칸/초 (사람보다 느릿느릿)
/** 깨어 있는 애가 한 구간에 자는 사람 옆으로 갈 확률 */
const VISIT_P = 0.4;

const hash = (a: number, b: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
/** 방석 색 (털 색과 어울리게) */
const CUSHION_COLOR: Record<CatKind, number> = { calico: 0x6f9a8a, ragdoll: 0xc77a8a, tabby: 0xd9a13b };
const idSeed = (id: string) => [...id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 1000;

type Pt = { col: number; row: number };

/** 쓰다듬기 / 츄르: 이 동안은 돌아다니지 않고 반응한다 */
export type CatReaction = 'pet' | 'treat';
export const CAT_REACT_MS: Record<CatReaction, number> = { pet: 4000, treat: CHURU_REACT_MS };
/** 같은 고양이에게 다시 할 수 있기까지 (반응 시작부터, 방 전체 공통: 잠금의 until) */
export const CAT_COOLDOWN_MS: Record<CatReaction, number> = { pet: 5000, treat: CHURU_COOLDOWN_MS };
const HEART_LIFE = 1400;

/** 작은 픽셀 하트 (5×5) */
const HEART = ['.x.x.', 'xxxxx', 'xxxxx', '.xxx.', '..x..'];

/** 지금 이 층에서 자고 있는 사람들 (씬이 넘겨준다) */
export type SleepersFn = () => (Pt & { id: string })[];

/** 씬이 넘겨주는 것들: 사람 위치(1등 팬 찾기), 반 기금 캣타워 */
export interface CatEnv {
  /** 이 층에 있는 그 사람의 위치 (없으면 null) */
  whereIs(uid: string): Pt | null;
  /** 캣타워가 있으면 그 칸과 꼭대기 높이 */
  tower(): { col: number; row: number; z: number } | null;
}
/** 1등 팬이 이 층에 있으면 한 구간에 그 곁으로 갈 확률 */
const FAN_P = 0.35;
/** 방석이 있으면 한 구간에 방석에 가서 쉴 확률 */
const CUSHION_P = 0.3;
/** 캣타워가 있으면 꼭대기에 올라가 쉴 확률 (1층 치즈) */
const TOWER_P = 0.25;

/**
 * 카페 고양이. 구간(24초)마다 목적지를 하나 골라 길찾기로 걸어가고, 도착하면 앉는다.
 * - 2층 짝: 한 마리는 정해진 자리에서 내내 자고(식빵 자세), 다른 한 마리는 놀다가
 *   가끔 자고 있는 사람 옆에 가서 앉아 바라본다.
 * - 1층 애는 카운터 앞을 오가며 앉거나 존다.
 */
export class CatSprite extends Phaser.GameObjects.Container {
  private body_: Phaser.GameObjects.Graphics;
  private label: Phaser.GameObjects.Text;
  private spots: Pt[];
  private seed: number;
  private drawnKey = '';
  private seg = -1;
  private path: Pt[] = [];
  private lookAt: Pt | null = null;
  private lastNow = 0;
  private restPose: CatPose = 'sit';
  private restAngle = Math.PI / 4;
  private heading = 0;
  /** 지금 하고 있는 반응 (쓰다듬기·츄르) */
  private reaction: { kind: CatReaction; start: number; until: number; face: Pt; sleeping: boolean } | null = null;
  private hearts: { born: number; x: number; drift: number }[] = [];
  private nextHeartAt = 0;
  private fx: Phaser.GameObjects.Graphics;
  private stick: Phaser.GameObjects.Graphics;
  private stickKey = '';
  private talk: Phaser.GameObjects.Text;
  /** 방석 (있으면 고양이 자리에 깔린다) */
  private cushionG: Phaser.GameObjects.Graphics | null = null;
  private goodsRef: CatGoodsDoc | undefined;
  private outfit: OutfitId | null = null;
  /** 캣타워 꼭대기에 올라가 있으면 그 자리 */
  private perch: { col: number; row: number; z: number } | null = null;
  private towerGoal: { col: number; row: number; z: number } | null = null;
  col = 0;
  row = 0;

  constructor(
    scene: Phaser.Scene,
    readonly def: CatDef,
    private map: CafeMap,
    private sleepers: SleepersFn,
    private env: CatEnv | null = null,
  ) {
    super(scene, 0, 0);
    const seatTiles = new Set(map.seats.map((s) => `${s.col},${s.row}`));
    this.spots = [];
    for (let r = def.area.r0; r <= def.area.r1; r++)
      for (let c = def.area.c0; c <= def.area.c1; c++)
        if (map.blocked[r]?.[c] === false && !seatTiles.has(`${c},${r}`) && !this.hiddenAt(c, r)) this.spots.push({ col: c + 0.5, row: r + 0.5 });
    this.seed = idSeed(def.id);
    const shadow = scene.add.ellipse(0, 1, 24, 11, 0x000000, 0.14);
    // 실제 비율보다 조금 크게 그려야 카페 전체 화면에서 알아볼 수 있다
    this.body_ = scene.add.graphics().setScale(1.4);
    this.label = scene.add
      .text(0, -40, def.name, { fontFamily: 'Galmuri11, sans-serif', fontSize: '10px', color: '#f6ead8', stroke: '#1a120d', strokeThickness: 3, resolution: 2 })
      .setOrigin(0.5)
      .setVisible(false);
    // 츄르 막대(몸과 같은 비율), 하트·말풍선
    this.stick = scene.add.graphics().setScale(1.4);
    this.fx = scene.add.graphics();
    this.talk = scene.add
      .text(12, -30, '', { fontFamily: 'Galmuri11, sans-serif', fontSize: '10px', color: '#f6ead8', backgroundColor: '#21170f', padding: { x: 4, y: 2 }, resolution: 2 })
      .setOrigin(0, 1)
      .setVisible(false);
    this.add([shadow, this.stick, this.body_, this.fx, this.talk, this.label]);
    scene.add.existing(this);
    // 마우스를 올리면 이름
    this.setSize(30, 30).setInteractive(new Phaser.Geom.Rectangle(-15, -28, 30, 30), Phaser.Geom.Rectangle.Contains);
    this.on('pointerover', () => this.label.setVisible(true));
    this.on('pointerout', () => this.label.setVisible(false));
    if (this.input) this.input.cursor = 'pointer';
    // 처음엔 이번 구간 목적지에 이미 와 있는 것으로 시작한다
    const now = Date.now();
    const start = this.spot(Math.floor(now / SEG_MS));
    this.col = start.col;
    this.row = start.row;
    this.update(now);
  }

  private spot(k: number): Pt {
    return this.spots[Math.floor(hash(this.seed, k) * this.spots.length)] ?? { col: 0.5, row: 0.5 };
  }

  private static sleeperAt(now: number) {
    return PAIR[hash(911, Math.floor(now / ROLE_MS)) < 0.5 ? 0 : 1]!;
  }

  /** 짝 중 자는 애의 자리: 시간대마다 하나 */
  private bedAt(now: number): Pt {
    return this.spots[Math.floor(hash(777, Math.floor(now / ROLE_MS)) * this.spots.length)] ?? { col: 0.5, row: 0.5 };
  }

  private isFloorFree(c: number, r: number) {
    return this.map.blocked[r]?.[c] === false && !this.map.seats.some((s) => s.col === c && s.row === r) && !this.hiddenAt(c, r);
  }

  /**
   * 카메라 쪽(+col, +row, 대각선) 칸에 가구·화분 같은 막힌 물건이 있으면 그 뒤에 가려진다.
   * 고양이는 작아서 거의 다 가려지니 이런 칸에는 앉거나 자지 않는다 (지나가는 건 괜찮음)
   */
  private hiddenAt(c: number, r: number) {
    const b = this.map.blocked;
    return b[r]?.[c + 1] === true || b[r + 1]?.[c] === true || b[r + 1]?.[c + 1] === true;
  }

  /** 이번 구간 목적지: 가끔은 자는 사람 바로 옆 빈 바닥, 아니면 구역 안 아무 곳 (자는 고양이 자리는 피함) */
  private pickTarget(k: number, now: number): { to: Pt; lookAt: Pt | null; rest?: boolean } {
    const sleepers = this.sleepers();
    if (sleepers.length && hash(this.seed + 11, k) < VISIT_P) {
      const who = [...sleepers].sort((a, b) => a.id.localeCompare(b.id))[Math.floor(hash(this.seed + 17, k) * sleepers.length)]!;
      const c0 = Math.floor(who.col);
      const r0 = Math.floor(who.row);
      const near: Pt[] = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dc || dr) && this.isFloorFree(c0 + dc, r0 + dr)) near.push({ col: c0 + dc + 0.5, row: r0 + dr + 0.5 });
      if (near.length) return { to: near[Math.floor(hash(this.seed + 13, k) * near.length)]!, lookAt: { col: who.col, row: who.row } };
    }
    // 1등 팬이 이 층에 있으면 그 곁으로 (모두 같은 구간 해시로 정해서 화면마다 같게)
    const fan = topFans(this.goods(), 1)[0];
    const fanAt = fan && this.env?.whereIs(fan.uid);
    if (fanAt && hash(this.seed + 31, k) < FAN_P) {
      const near = this.freeAround(fanAt);
      if (near.length) return { to: near[Math.floor(hash(this.seed + 37, k) * near.length)]!, lookAt: { col: fanAt.col, row: fanAt.row } };
    }
    const tower = this.def.floor === 1 ? this.env?.tower() : null;
    if (tower && hash(this.seed + 41, k) < TOWER_P) {
      // 캣타워 앞 칸까지 걸어가서 꼭대기로 폴짝
      const near = this.freeAround({ col: tower.col + 0.5, row: tower.row + 0.5 });
      if (near.length) {
        this.towerGoal = tower;
        return { to: near[Math.floor(hash(this.seed + 43, k) * near.length)]!, lookAt: null };
      }
    }
    if (this.goods()?.cushion && hash(this.seed + 47, k) < CUSHION_P) return { to: this.cushionSpot(), lookAt: null, rest: true };
    const bed = PAIR.includes(this.def.id) ? this.bedFor(this.otherSleeper(now), now) : null;
    let p = this.spot(k);
    if (this.goods()?.cushion && p.col === this.cushionSpot().col && p.row === this.cushionSpot().row) p = this.spot(k + 3000);
    if (bed && p.col === bed.col && p.row === bed.row) p = this.spot(k + 1000);
    // 반 기금 장식(캣타워·화분)이 나중에 놓여 막힌 칸이면 다른 곳
    if (this.map.blocked[Math.floor(p.row)]?.[Math.floor(p.col)]) p = this.spot(k + 2000);
    return { to: p, lookAt: null };
  }

  /** 월드 좌표가 이 고양이 클릭 영역(setInteractive 의 사각형) 안인가 */
  contains(wx: number, wy: number) {
    return wx >= this.x - 15 && wx <= this.x + 15 && wy >= this.y - 28 && wy <= this.y + 2;
  }

  /** 2층 짝 중 지금 자는 차례인가 */
  isSleeping(now: number) {
    return PAIR.includes(this.def.id) && CatSprite.sleeperAt(now) === this.def.id;
  }

  /**
   * 쓰다듬기 / 츄르 주기. toward 는 바라볼 곳(한 사람의 위치). now 는 반응을 시작한 시각(내 시계)이라
   * 다른 사람이 조금 전에 시작한 반응이면 과거 시각이 와서 남은 만큼만 보인다.
   * 쿨타임·누가 하는지는 방 전체 잠금(multiplayer/interact)이 정한다.
   * 자는 고양이는 쓰다듬어도 식빵 자세 그대로 하트만 나오고, 츄르는 일어나 앉아 먹은 뒤 다시 잔다.
   */
  react(kind: CatReaction, toward: Pt | null, now: number) {
    const face = toward ?? { col: this.col + 1, row: this.row + 1 }; // 없으면 카메라 쪽
    this.reaction = { kind, start: now, until: now + CAT_REACT_MS[kind], face, sleeping: this.isSleeping(now) };
    this.nextHeartAt = now;
    this.talk.setText(kind === 'pet' ? '골골' : '할짝할짝').setVisible(true);
  }

  update(now: number) {
    if (!this.spots.length) return;
    this.syncGoods();
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    this.drawFx(now);

    if (this.reaction) {
      const r = this.reaction;
      if (now < r.until) {
        this.updateReaction(r, now);
        return;
      }
      // 끝: 츄르를 다 먹었으면 하트 한 무더기
      this.reaction = null;
      this.talk.setVisible(false);
      this.stick.clear();
      this.stickKey = '';
      if (r.kind === 'treat') for (let i = 0; i < 3; i++) this.addHeart(now + i * 90);
    }

    // 2층 짝 중 자는 차례: 정해진 자리에서 내내 식빵 자세로 잔다
    if (this.isSleeping(now)) {
      this.perch = null;
      const bed = this.bedFor(this.def.id, now);
      this.col = bed.col;
      this.row = bed.row;
      this.path = [];
      this.seg = -1;
      this.draw('loaf', this.sleepAngle(now), 0);
      return;
    }

    // 새 구간이 되면 목적지를 정하고 길을 찾는다 (구간 시작은 고양이마다 조금씩 어긋나게)
    const k = Math.floor((now + this.seed * 37) / SEG_MS);
    if (k !== this.seg) {
      this.seg = k;
      this.perch = null;
      this.towerGoal = null;
      const { to, lookAt, rest } = this.pickTarget(k, now);
      this.lookAt = lookAt;
      const tiles = findPath(this.map.blocked, { col: Math.floor(this.col), row: Math.floor(this.row) }, { col: Math.floor(to.col), row: Math.floor(to.row) }, 3000, this.map.heights, STEP_HEIGHT);
      this.path = tiles ? tiles.map((t) => ({ col: t.col + 0.5, row: t.row + 0.5 })) : [];
      if (this.path.length) this.path[this.path.length - 1] = to;
      this.restPose = rest ? 'loaf' : PAIR.includes(this.def.id) || lookAt || hash(this.seed + 3, k) < 0.45 ? 'sit' : 'loaf';
      this.restAngle = hash(this.seed + 5, k) < 0.6 ? Math.PI / 4 : hash(this.seed + 7, k) * Math.PI * 2;
    }

    if (this.path.length) {
      // 길을 따라 걷는다
      let step = SPEED * dt;
      while (step > 0 && this.path.length) {
        const next = this.path[0]!;
        const dc = next.col - this.col;
        const dr = next.row - this.row;
        const d = Math.hypot(dc, dr);
        if (d > 1e-4) this.heading = Math.atan2(dr, dc);
        if (d <= step) {
          this.col = next.col;
          this.row = next.row;
          this.path.shift();
          step -= d;
        } else {
          this.col += (dc / d) * step;
          this.row += (dr / d) * step;
          step = 0;
        }
      }
      this.draw('walk', this.heading, Math.floor(now / 160) % 4);
      return;
    }
    // 캣타워 앞에 왔으면 꼭대기로 (다음 구간이 되면 내려온다)
    if (this.towerGoal) {
      this.perch = this.towerGoal;
      this.towerGoal = null;
    }
    if (this.perch) {
      this.draw('loaf', this.restAngle, 0);
      return;
    }
    // 도착: 자는 사람 옆이면 그쪽을 보고 앉는다
    const angle = this.lookAt ? Math.atan2(this.lookAt.row - this.row, this.lookAt.col - this.col) : this.restAngle;
    this.draw(this.lookAt ? 'sit' : this.restPose, angle, 0);
  }

  private updateReaction(r: NonNullable<CatSprite['reaction']>, now: number) {
    const toward = Math.atan2(r.face.row - this.row, r.face.col - this.col);
    const t = now - r.start;
    if (r.kind === 'pet') {
      if (now >= this.nextHeartAt) {
        this.addHeart(now);
        this.nextHeartAt = now + 650;
      }
      if (r.sleeping) this.draw('loaf', this.sleepAngle(now), 0);
      else this.draw('sit', toward, 0);
      return;
    }
    // 츄르: 앞에 막대가 나오고, 잠깐 냄새 맡은 뒤 고개를 까딱이며 핥는다
    if (t > 600 && now >= this.nextHeartAt) {
      this.addHeart(now);
      this.nextHeartAt = now + 900;
    }
    this.drawStick(toward);
    this.draw('sit', toward, t > 350 ? Math.floor(t / 200) % 2 : 0);
  }

  private sleepAngle(now: number) {
    return hash(this.seed + 21, Math.floor(now / ROLE_MS)) * Math.PI * 2;
  }

  private addHeart(born: number) {
    this.hearts.push({ born, x: (Math.random() - 0.5) * 12, drift: Math.random() * Math.PI * 2 });
  }

  /** 떠오르는 하트들 (컨테이너 기준 화면 좌표) */
  private drawFx(now: number) {
    if (!this.hearts.length) return;
    this.hearts = this.hearts.filter((h) => now - h.born < HEART_LIFE);
    const g = this.fx.clear();
    const px = 1.5;
    for (const h of this.hearts) {
      const age = now - h.born;
      if (age < 0) continue;
      const k = age / HEART_LIFE;
      const a = 1 - k * k;
      const x = h.x + Math.sin(h.drift + k * 5) * 2.5 - 2.5 * px;
      const y = -24 - k * 30 - 2.5 * px;
      // 테두리 먼저, 위에 분홍 칸
      HEART.forEach((line, j) => {
        for (let i = 0; i < 5; i++) if (line[i] === 'x') g.fillStyle(0x6a1f33, a).fillRect(x + i * px - 0.7, y + j * px - 0.7, px + 1.4, px + 1.4);
      });
      HEART.forEach((line, j) => {
        for (let i = 0; i < 5; i++) if (line[i] === 'x') g.fillStyle(i === 1 && j === 1 ? 0xffc2d0 : 0xff6f8e, a).fillRect(x + i * px, y + j * px, px, px);
      });
    }
  }

  /** 고양이 코앞에 세운 츄르 막대 (흰 봉지 + 주황 띠 + 짜낸 간식) */
  private drawStick(angle: number) {
    const q = quantizeAngle(angle);
    const key = q.toFixed(2);
    if (key === this.stickKey) return;
    this.stickKey = key;
    const dx = Math.cos(q) * 9.5;
    const dy = Math.sin(q) * 9.5;
    const g = this.stick.clear();
    fillPolys(g, [
      ...boxPolys(dx - 1.2, dy - 1.2, 5, 2.4, 2.4, 7, 0xf4efe6),
      ...boxPolys(dx - 1.25, dy - 1.25, 8, 2.5, 2.5, 1.6, 0xe8743a),
      ...boxPolys(dx - 1.2, dy - 1.2, 12, 2.4, 2.4, 1.6, 0xe8743a),
      ...boxPolys(dx - 0.8, dy - 0.8, 13.6, 1.6, 1.6, 1.2, 0xd9a46a),
    ]);
    // 고양이보다 카메라 쪽이면 몸 앞에, 아니면 뒤에
    if (Math.cos(q) + Math.sin(q) > 0) this.moveAbove(this.stick, this.body_);
    else this.moveBelow(this.stick, this.body_);
  }

  private draw(pose: CatPose, angle: number, frame: number) {
    const key = `${pose}|${quantizeAngle(angle).toFixed(2)}|${frame}|${this.outfit ?? ''}`;
    if (key !== this.drawnKey) {
      this.drawnKey = key;
      this.body_.clear();
      fillPolys(this.body_, catPolys(this.def.kind, quantizeAngle(angle), pose, frame, this.outfit));
    }
    // 캣타워 위: 칸은 앞 칸 그대로 두고(다가가기용) 그림만 꼭대기에
    const at = this.perch && !this.reaction ? { col: this.perch.col + 0.5, row: this.perch.row + 0.5 } : this;
    const p = project(at.col * UNIT, at.row * UNIT, this.perch && !this.reaction ? this.perch.z : 0);
    this.setPosition(p.x, p.y);
    this.setDepth(depthOf(at.col, at.row) + 1);
  }

  private goods(): CatGoodsDoc | undefined {
    return useCatGoodsStore.getState().goods[this.def.id];
  }

  /** 용품 문서가 바뀌었으면 옷·방석을 다시 맞춘다 (바뀔 때만) */
  private syncGoods() {
    const g = this.goods();
    if (g === this.goodsRef) return;
    this.goodsRef = g;
    this.outfit = g?.outfit ?? null;
    if (g?.cushion && !this.cushionG) {
      const c = this.cushionSpot();
      const p = project(c.col * UNIT, c.row * UNIT);
      const color = CUSHION_COLOR[this.def.kind];
      this.cushionG = this.scene.add.graphics().setScale(1.4).setPosition(p.x, p.y).setDepth(depthOf(c.col, c.row) - 1);
      fillPolys(this.cushionG, [
        ...boxPolys(-9, -9, 0, 18, 18, 3, shade(color, -0.12)),
        ...boxPolys(-8, -8, 3, 16, 16, 1.5, color),
        ...boxPolys(-1, -1, 4.5, 2, 2, 0.6, shade(color, -0.25)),
      ]);
      this.once(Phaser.GameObjects.Events.DESTROY, () => this.cushionG?.destroy());
    } else if (!g?.cushion && this.cushionG) {
      this.cushionG.destroy();
      this.cushionG = null;
    }
  }

  /** 방석 자리: 고양이마다 정해진 한 곳 (2층 둘은 서로 다른 곳) */
  private cushionSpot(): Pt {
    return CatSprite.cushionOf(this.def.id, this.spots);
  }

  private static cushionOf(id: string, spots: Pt[]): Pt {
    const i = Math.floor(hash(idSeed(id) + 99, 5) * spots.length);
    const j = id === PAIR[1] && i === Math.floor(hash(idSeed(PAIR[0]!) + 99, 5) * spots.length) ? (i + 3) % spots.length : i;
    return spots[j] ?? { col: 0.5, row: 0.5 };
  }

  /** 2층 짝 중 지금 자는 애 */
  private otherSleeper(now: number) {
    return CatSprite.sleeperAt(now);
  }

  /** 자는 애의 잠자리: 그 애 방석이 있으면 방석, 아니면 시간대마다 정한 곳 */
  private bedFor(id: string, now: number): Pt {
    if (useCatGoodsStore.getState().goods[id]?.cushion) return CatSprite.cushionOf(id, this.spots);
    return this.bedAt(now);
  }

  /** 그 지점 둘레 빈 바닥 칸들 */
  private freeAround(at: Pt): Pt[] {
    const c0 = Math.floor(at.col);
    const r0 = Math.floor(at.row);
    const near: Pt[] = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dc || dr) && this.isFloorFree(c0 + dc, r0 + dr)) near.push({ col: c0 + dc + 0.5, row: r0 + dr + 0.5 });
    return near;
  }
}
