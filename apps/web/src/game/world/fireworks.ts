import Phaser from 'phaser';

/** 폭죽 모양: 둥글게 퍼지거나 하트 모양으로 */
export type BurstShape = 'ring' | 'heart';

type Spark = { x: number; y: number; vx: number; vy: number; life: number; color: number };

/**
 * 불꽃 입자. 새해 불꽃놀이와 광장 폭죽이 같이 쓴다.
 * 더하기 합성 그래픽 하나에 매 프레임 다시 그리되, 불꽃이 없으면 아무것도 하지 않는다.
 */
export class Sparks {
  private fx: Phaser.GameObjects.Graphics;
  private sparks: Spark[] = [];

  constructor(scene: Phaser.Scene, depth: number) {
    this.fx = scene.add.graphics().setDepth(depth).setBlendMode(Phaser.BlendModes.ADD);
    const step = (_t: number, delta: number) => this.step(delta);
    scene.events.on(Phaser.Scenes.Events.UPDATE, step);
    const off = () => scene.events.off(Phaser.Scenes.Events.UPDATE, step);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, off);
    scene.events.once(Phaser.Scenes.Events.DESTROY, off);
  }

  /** (x, y) 에서 한 번 터진다. colors 중 하나(섞기면 입자마다)로 */
  burst(x: number, y: number, colors: number[], shape: BurstShape = 'ring', mixed = false) {
    const n = shape === 'heart' ? 44 : 36;
    const base = colors[Math.floor(Math.random() * colors.length)]!;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const color = mixed ? colors[i % colors.length]! : base;
      if (shape === 'heart') {
        // 하트 곡선 (위가 -y)
        const hx = 16 * Math.sin(a) ** 3;
        const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
        this.sparks.push({ x, y, vx: hx * 5.2, vy: hy * 5.2, life: 1, color });
      } else {
        const v = 60 + Math.random() * 50;
        this.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color });
      }
    }
  }

  get active() {
    return this.sparks.length > 0;
  }

  clear() {
    if (!this.sparks.length) return;
    this.sparks = [];
    this.fx.clear();
  }

  private step(delta: number) {
    if (!this.sparks.length) return;
    const dt = Math.min(0.05, delta / 1000);
    const fx = this.fx.clear();
    for (const sp of this.sparks) {
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 40 * dt;
      sp.vx *= 1 - dt * 0.6;
      sp.life -= dt * 0.7;
      if (sp.life > 0) fx.fillStyle(sp.color, sp.life).fillRect(sp.x - 1.2, sp.y - 1.2, 2.4, 2.4);
    }
    this.sparks = this.sparks.filter((sp) => sp.life > 0);
    if (!this.sparks.length) fx.clear();
  }
}
