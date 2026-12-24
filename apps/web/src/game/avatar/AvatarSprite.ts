import Phaser from 'phaser';
import { equippedItems, isActId, tagStyle, type ActId, type Appearance, type Equipped, type ItemDef, type NameTag } from '@doit/shared';
import { UNIT, depthOf, fillPolys, project } from '../iso';
import { ACT_FRAMES, AVATAR_HEIGHT, FACING_ANGLE, avatarPolys, quantizeAngle, shownAct, type Facing, type Pose } from './model';
import type { Bubble } from '../../multiplayer/presence';
import type { Poly } from '../voxel';

const TEXT_STYLE: Phaser.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'Galmuri11, sans-serif',
  fontSize: '11px',
  color: '#ffffff',
  stroke: '#1e140f',
  strokeThickness: 3,
  resolution: 2,
};

/** 월드 위의 복셀 캐릭터 (그림 + 그림자 + 이름표 + 말풍선) */
export class AvatarSprite extends Phaser.GameObjects.Container {
  col = 0;
  row = 0;
  facing: Facing = 'pr';
  /** 실제로 바라보는 각도 (16방향으로 끊음) */
  angle = FACING_ANGLE.pr;
  pose: Pose = 'stand';
  /** 춤·기타 같은 동작. 자세가 맞을 때만 보인다 (서 있거나, 앉아서 되는 동작) */
  act: ActId | null = null;
  private frame = 0;
  private frameTime = 0;
  private body_: Phaser.GameObjects.Graphics;
  /** 엎드려 잘 때 책상 위 상체: 책상보다 앞에 그려야 해서 컨테이너 밖에 따로 둔다 */
  private upper: Phaser.GameObjects.Graphics;
  private upperBias = 0;
  /** 소파·벤치처럼 여러 칸짜리 가구에 앉았을 때: 옆 칸 가구 조각에 몸이 가려지지 않게 가구 맨 앞 칸보다 위에 그린다 */
  private depthBias = 0;
  setDepthBias(b: number) {
    if (b === this.depthBias) return;
    this.depthBias = b;
    this.applyZ();
  }
  private nameText: Phaser.GameObjects.Text;
  private bubble: Phaser.GameObjects.Text;
  private shadow!: Phaser.GameObjects.Container;
  private drawnKey = '';
  private items: ItemDef[] = [];

  constructor(scene: Phaser.Scene, private appearance: Appearance, name: string, equipped?: Equipped) {
    super(scene, 0, 0);
    const shadow = scene.add.container(0, 0, [scene.add.ellipse(0, 1, 30, 15, 0x000000, 0.1), scene.add.ellipse(0, 1, 20, 10, 0x000000, 0.16)]);
    this.shadow = shadow;
    this.body_ = scene.add.graphics();
    this.upper = scene.add.graphics().setVisible(false);
    this.once(Phaser.GameObjects.Events.DESTROY, () => this.upper.destroy());
    this.nameText = scene.add.text(0, -AVATAR_HEIGHT - 12, name, TEXT_STYLE).setOrigin(0.5);
    this.bubble = scene.add
      .text(0, -AVATAR_HEIGHT - 20, '', {
        ...TEXT_STYLE,
        fontSize: '11px',
        color: '#f6ead8',
        backgroundColor: '#21170fe6',
        padding: { x: 5, y: 3 },
        strokeThickness: 0,
        align: 'center',
        // 채팅처럼 긴 문장은 줄바꿈 (한글은 띄어쓰기가 없어도 끊기게)
        wordWrap: { width: 160, useAdvancedWrap: true },
      })
      .setOrigin(0.5, 1)
      .setVisible(false);
    this.add([shadow, this.body_, this.nameText, this.bubble]);
    scene.add.existing(this);
    this.items = equippedItems(equipped);
    this.redraw();
  }

  setLook(appearance: Appearance, name?: string, equipped?: Equipped) {
    this.appearance = appearance;
    this.items = equippedItems(equipped);
    if (name !== undefined && name !== this.nameText.text) {
      this.nameText.setText(name);
      this.drawFrame();
    }
    this.drawnKey = '';
    this.redraw();
  }

  // ── 이름표 꾸미기 (이름 색·테두리·칭호) ──
  /** 이름표 테두리 (고른 사람만 만든다) */
  private tagBox: Phaser.GameObjects.Graphics | null = null;
  /** 이름 위 작은 칭호 줄 (고른 사람만 만든다) */
  private titleText: Phaser.GameObjects.Text | null = null;
  private tagKey = '';
  private tagFrame: { bg: string; line: string } | null = null;

  /** 바뀌었을 때만 다시 그린다 (매 프레임 부르지 않는다) */
  setTag(tag: NameTag | null | undefined) {
    const key = tag ? `${tag.color ?? ''}|${tag.frame ?? ''}|${tag.title ?? ''}` : '';
    if (key === this.tagKey) return;
    this.tagKey = key;
    const s = tagStyle(tag);
    this.nameText.setColor(s.color ?? '#ffffff');
    this.tagFrame = s.frame;
    if (s.frame && !this.tagBox) {
      this.tagBox = this.scene.add.graphics();
      this.addAt(this.tagBox, this.getIndex(this.nameText));
    }
    this.tagBox?.setVisible(!!s.frame);
    this.drawFrame();
    if (s.title) {
      if (!this.titleText) {
        this.titleText = this.scene.add.text(0, 0, '', { ...TEXT_STYLE, fontSize: '10px', color: '#ffe3a3', strokeThickness: 3 }).setOrigin(0.5);
        this.addAt(this.titleText, this.getIndex(this.nameText));
      }
      this.titleText.setText(s.title).setVisible(true);
    } else this.titleText?.setVisible(false);
    this.placeLabels();
  }

  private drawFrame() {
    const g = this.tagBox;
    const f = this.tagFrame;
    if (!g || !f) return;
    const w = Math.ceil(this.nameText.width) + 6;
    const h = 15;
    g.clear();
    g.fillStyle(Phaser.Display.Color.HexStringToColor(f.bg).color, 0.88).fillRoundedRect(-w / 2, -h / 2, w, h, 3);
    g.lineStyle(1, Phaser.Display.Color.HexStringToColor(f.line).color, 1).strokeRoundedRect(-w / 2, -h / 2, w, h, 3);
  }

  /** 앉거나 누우면(lift) 이름표가 내려온다. 칭호가 있으면 말풍선을 한 줄 위로 */
  private lift = 0;
  private placeLabels() {
    const y = -AVATAR_HEIGHT - 12 + this.lift;
    this.nameText.setY(y);
    this.tagBox?.setY(y);
    const titled = !!this.titleText?.visible;
    this.titleText?.setY(y - 12);
    this.bubble.setY(-AVATAR_HEIGHT - 20 + this.lift - (titled ? 12 : 0));
  }

  private bubbleData: Bubble | null = null;
  private hovered = false;

  setBubble(b: Bubble | null) {
    this.bubbleData = b;
    this.renderBubble();
  }

  private renderBubble() {
    const b = this.bubbleData;
    this.bubble.setVisible(!!b);
    if (b) this.bubble.setText(this.hovered && b.detail ? b.detail : b.text);
    // 마우스를 올린 캐릭터는 맨 앞으로
    this.bubble.setDepth(this.hovered ? 1 : 0);
  }

  /** 마우스를 올리면 말풍선을 자세히 보여준다 */
  enableHover() {
    this.setSize(26, AVATAR_HEIGHT + 10);
    this.setInteractive(new Phaser.Geom.Rectangle(-13, -AVATAR_HEIGHT - 6, 26, AVATAR_HEIGHT + 10), Phaser.Geom.Rectangle.Contains);
    this.on('pointerover', () => {
      this.hovered = true;
      this.renderBubble();
    });
    this.on('pointerout', () => {
      this.hovered = false;
      this.renderBubble();
    });
  }

  /** 칸별 바닥 높이 (다락, 계단). 씬이 넣어준다 */
  heightAt: (col: number, row: number) => number = () => 0;
  private elev = 0;
  private elevTarget = 0;
  private baseY = 0;
  private placed = false;

  setTilePos(col: number, row: number) {
    this.col = col;
    this.row = row;
    const p = project(col * UNIT, row * UNIT);
    this.elevTarget = this.heightAt(col, row);
    if (!this.placed) {
      this.z = this.elevTarget;
      this.placed = true;
    }
    this.baseY = p.y;
    this.x = p.x;
    this.applyZ();
  }

  /** 높이는 계단을 오르내릴 때 부드럽게 따라간다 */
  private applyZ() {
    this.y = this.baseY - this.z;
    // 높은 곳(다락)에 있으면 같은 칸의 바닥 조각보다 위에 그려야 한다
    this.setDepth(depthOf(this.col, this.row) + this.z * 2 + this.depthBias);
    this.upper.setPosition(this.x, this.y).setDepth(this.depth + this.upperBias);
  }

  setVisible(v: boolean) {
    super.setVisible(v);
    this.upper?.setVisible(v && this.upperBias > 0);
    return this;
  }

  private stepZ(delta: number) {
    if (Math.abs(this.elevTarget - this.z) < 0.1) return;
    this.z += (this.elevTarget - this.z) * Math.min(1, delta / 90);
    this.applyZ();
  }

  /** facing 은 4방향 이름(자리) 또는 각도(이동 방향) */
  setPose(pose: Pose, facing: Facing | number = this.angle) {
    if (pose !== this.pose) this.frame = 0;
    this.pose = pose;
    if (typeof facing === 'string') {
      this.facing = facing;
      this.angle = FACING_ANGLE[facing];
    } else this.angle = quantizeAngle(facing);
    this.redraw();
  }

  /** 동작 시작/끝. 모르는 값(새 버전 클라이언트의 동작 등)은 무시한다 */
  setAct(act: ActId | null | undefined) {
    const a = isActId(act) ? act : null;
    if (a === this.act) return;
    this.act = a;
    this.frame = 0;
    this.frameTime = 0;
    this.redraw();
  }

  tick(delta: number) {
    this.stepZ(delta);
    const act = shownAct(this.pose, this.act);
    if (act) {
      const { ms, n } = ACT_FRAMES[act];
      this.frameTime += delta;
      if (this.frameTime > ms) {
        this.frameTime = 0;
        this.frame = (this.frame + 1) % n;
        this.redraw();
      }
      return;
    }
    if (this.pose !== 'walk' && this.pose !== 'work') return;
    this.frameTime += delta;
    if (this.frameTime > (this.pose === 'work' ? 240 + Math.random() * 200 : 180)) {
      this.frameTime = 0;
      this.frame = (this.frame + 1) % 4;
      this.redraw();
    }
  }

  private redraw() {
    const act = shownAct(this.pose, this.act);
    const key = `${this.pose}|${act}|${this.angle.toFixed(3)}|${this.frame}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    this.body_.clear();
    this.upper.clear();
    // 책상이 카메라 쪽(+col/+row)에 있을 때만 상체를 따로 앞에 그린다
    const towardCam = Math.cos(this.angle) + Math.sin(this.angle);
    const split = this.pose === 'sleep' && towardCam > 0.5;
    const out: { upper?: Poly[] } = {};
    fillPolys(this.body_, avatarPolys(this.appearance, this.angle, this.pose, this.frame, this.items, split ? out : undefined, act));
    if (out.upper) fillPolys(this.upper, out.upper);
    this.upperBias = split ? 150 : 0;
    this.upper.setVisible(split && this.visible);
    this.applyZ();
    // 소파·빈백에 누우면 가구가 그림자를 대신하니 발밑 그림자는 숨긴다 (떠 보이지 않게)
    this.shadow.setVisible(this.pose !== 'lie' && this.pose !== 'lean');
    const lift = this.pose === 'sit' || this.pose === 'work' ? 18 : this.pose === 'sleep' ? 26 : this.pose === 'lie' ? 36 : this.pose === 'lean' ? 26 : 0;
    if (lift !== this.lift) {
      this.lift = lift;
      this.placeLabels();
    }
  }
}

/** 이동 벡터(타일 축) → 바라보는 각도 */
export function facingFromDelta(dc: number, dr: number, fallback: number): number {
  if (Math.abs(dc) < 1e-6 && Math.abs(dr) < 1e-6) return fallback;
  return Math.atan2(dr, dc);
}
