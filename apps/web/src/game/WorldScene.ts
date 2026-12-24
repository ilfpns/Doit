import Phaser from 'phaser';
import { UNIT, depthOf, fillPolys, screenToTile, project } from './iso';
import { AvatarSprite, facingFromDelta } from './avatar/AvatarSprite';
import { FACING_ANGLE, shownAct } from './avatar/model';
import { CATS, CatSprite } from './CatSprite';
import { sleepersFor, useMembersStore } from '../multiplayer/sleepers';
import { evictBakedExcept } from './bake';
import { setupInteractions } from './Interactions';
import { Turntable } from './Turntable';
import { setupPlazaFireworks } from './PlazaFireworks';
import { CAT_TOWER, setupClassDecor } from './world/classDecor';
import { findPath } from './path';
import { buildFloor, isWorkFloor, sceneKey, type CafeMap, type Floor, type Portal } from './world/cafe';
import { useAuthStore } from '../stores/auth';
import { cafeBounds, chairRegistry, renderCafe, seatItemPolys } from './world/renderCafe';
import { FACING_DELTA, STEP_HEIGHT, type Seat } from './world/types';
import { MENU_BY_ID, isCafeId, liveAct, normalizeAppearance, normalizeDesk, type Desk, type MenuId } from '@doit/shared';
import { treatPreviewPolys } from './world/deskItems';
import { gameEvents, useGameStore } from '../stores/game';
import { useRoomStore } from '../stores/room';
import { bubbleFor, type PresenceState } from '../multiplayer/presence';

const SPEED = 2.6; // 타일/초 (차분하게)
const SEAT_REACH = 1.6;
/** 직전에 있던 곳: 문으로 도착하면 그곳으로 이어진 문 앞에 선다 (1층엔 광장 문과 회의룸 문이 있다) */
let cameFrom: Floor | null = null;


type Tile = { col: number; row: number };

/** 카페 디오라마: 이동(WASD/방향키/클릭), 고정 카메라, 자리 앉기 */
export class WorldScene extends Phaser.Scene {
  private map!: CafeMap;
  private player!: AvatarSprite;
  /** 따라갈 지점들 (타일 좌표, 실수) */
  private path: Tile[] = [];
  private seat: Seat | null = null;
  private pendingSeat: Seat | null = null;
  private keys!: Record<'up' | 'down' | 'left' | 'right' | 'w' | 'a' | 's' | 'd' | 'e', Phaser.Input.Keyboard.Key>;
  private seatMarker!: Phaser.GameObjects.Graphics;
  private lastPublish = 0;
  private tapUntil: Partial<Record<string, number>> = {};
  private hoverMarker!: Phaser.GameObjects.Graphics;
  private narrow = false;
  private baseZoom = 1;
  private zoomTarget = 1;
  private zoomAnchor: { x: number; y: number } | null = null;
  private home = { x: 0, y: 0 };
  private hoverLabel!: Phaser.GameObjects.Text;
  private hoverSeat: Seat | null = null;
  private exitPending = false;
  private exited = false;
  private stairsReadyAt = 0;
  private doorReadyAt = 0;
  private hoverDoor = false;
  /** 문을 눌러서 걸어가는 중이면 그 문 */
  private pendingPortal: Portal | null = null;
  private finalGoal: { goal: Tile; seat: Seat | null } | null = null;
  /**
   * 고양이·어항 앞으로 걸어가는 중이면 도착했을 때 부를 콜백 (approach).
   * goal 은 그때 walkTo 에 넘긴 목표 객체: finalGoal.goal 이 다른 것으로 바뀌면(다른 곳 클릭·자리 찾기) 취소된 것
   */
  private arrival: { goal: Tile; cb: () => void } | null = null;
  /** 씬 클릭을 먼저 받아 보는 곳 (고양이·어항·메뉴). true 면 걷지 않는다 */
  private clickHook: ((p: Phaser.Input.Pointer) => boolean) | null = null;
  /** LP 턴테이블 (1층 카페·광장). 누르면 음악 신청 창 */
  private turntable: Turntable | null = null;
  private unsub: (() => void)[] = [];
  /** 다른 친구들 캐릭터 */
  private remotes = new Map<string, Remote>();
  private lastBubble = 0;
  private barista: AvatarSprite | null = null;
  private cats: CatSprite[] = [];
  /** 바리스타: 카운터 뒤를 오가며 음료를 만든다 */
  private baristaTask = { target: 11.5, busyUntil: 0 };
  /** 사람이 앉은 자리 책상 위 소품 (그 사람이 고른 노트북, 음료). key 가 바뀌면 다시 그린다 */
  private seatItems = new Map<string, { g: Phaser.GameObjects.Graphics; key: string }>();
  /** 작업 중 클릭으로 자리를 뜰 땐 한 번 더 눌러야 일어난다 (실수로 나가지는 것 방지) */
  private leaveArmedUntil = 0;
  private leaveHint!: Phaser.GameObjects.Text;
  /** 바리스타 커피: 이 시각 전에는 다시 못 받는다 (연타 방지) */
  private coffeeReadyAt = 0;

  constructor() {
    super('World');
  }

  create() {
    this.exited = false;
    this.exitPending = false;
    this.path = [];
    this.seat = null;
    this.pendingSeat = null;
    this.remotes = new Map();
    this.seatItems = new Map();
    this.hoverSeat = null;
    this.arrival = null;
    this.leaveArmedUntil = 0;
    this.coffeeReadyAt = 0;
    // 카페는 반마다 색이 다를 수 있다 (4반 남색). 어드민이 다른 반을 둘러보는 중이면 그 반 색
    this.map = buildFloor(useGameStore.getState().floor, useGameStore.getState().visitCafe ?? this.myCafe() ?? undefined);
    // 다른 곳에서 구워 둔 텍스처는 버린다 (GPU 메모리 절약). 지금 곳 것만 남긴다
    evictBakedExcept(this, `floor${sceneKey(this.map)}`);
    for (const key of this.textures.getTextureKeys()) if (key.startsWith('floor-') && key !== `floor-${sceneKey(this.map)}`) this.textures.remove(key);
    renderCafe(this, this.map);

    // 카운터 뒤 바리스타 (1층만)
    this.barista = null;
    // 이 층의 고양이
    // 반 공동 기금으로 열린 장식 (1층 카페: 지금 보는 반 / 광장: 금색 간판). 구운 텍스처와 따로 그려서 반끼리 섞이지 않는다
    const decor = setupClassDecor(this, this.map, () => useGameStore.getState().visitCafe ?? this.myCafe());
    this.unsub.push(useGameStore.subscribe((s, prev) => s.visitCafe !== prev.visitCafe && decor.refresh()));
    setupPlazaFireworks(this, this.map);
    const catEnv = {
      // 1등 팬 위치: 나 또는 이 층의 친구
      whereIs: (uid: string) => {
        if (uid === useAuthStore.getState().uid) return this.player?.active ? { col: this.player.col, row: this.player.row } : null;
        const r = this.remotes.get(uid);
        return r && !r.state.offlineAt ? { col: r.state.col, row: r.state.row } : null;
      },
      tower: () => (this.map.floor === 1 && decor.has('catTower') ? CAT_TOWER : null),
    };
    this.cats = CATS.filter((c) => c.floor === this.map.floor).map((c) => new CatSprite(this, c, this.map, () => this.sleepingPeople(), catEnv));
    // 고양이 쓰다듬기·츄르, 어항 밥 주기: 앞까지 걸어가서 메뉴 (approach), 방 전체 잠금·반응 공유
    this.turntable = Turntable.create(this, this.map);
    this.clickHook = setupInteractions(this, this.map, this.cats, {
      player: () => this.player,
      seated: () => !!this.seat,
      approach: (goal, exact, cb) => this.approach(goal, exact, cb),
      // 같은 프레임에 다른 곳을 눌렀으면(finalGoal 이 바뀜) 이미 취소된 것으로 본다
      approaching: () => !!this.arrival && this.finalGoal?.goal === this.arrival.goal,
      cancelApproach: () => this.cancelApproach(),
      face: (t) => this.player.setPose('stand', Math.atan2(t.row - this.player.row, t.col - this.player.col)),
    }, this.turntable);
    if (this.map.barista) {
      this.barista = new AvatarSprite(this, normalizeAppearance({ skin: 1, hair: 0, hairStyle: 'bob', top: 3, bottom: 1, shoes: 1 }), '바리스타');
      this.barista.setTilePos(this.map.barista.col, this.map.barista.row);
      this.barista.setPose('work', 'pr');
    }

    const st = useGameStore.getState();
    this.player = new AvatarSprite(this, st.appearance, st.name, st.equipped);
    this.player.heightAt = this.heightAt;
    this.player.setTag(st.tag);
    this.player.enableHover();
    // 계단으로 올라오거나 내려왔으면 계단 입구에서 시작
    const viaStairs = st.arrivedVia === 'stairs';
    const woke = st.arrivedVia === 'wake' && st.wakeAt;
    // 문으로 들어오거나 나왔으면 그 문 바로 앞 (광장에선 우리 반 카페 문 앞)
    const viaDoor = st.arrivedVia === 'door' ? this.doorArrival() : null;
    const [g0] = this.map.stairsGate.cols;
    const start = woke
      ? { col: st.wakeAt!.col + 0.5, row: st.wakeAt!.row + 0.5 }
      : viaStairs
        ? { col: g0 + 1, row: this.map.rows - 0.7 }
        : viaDoor
          ? { col: viaDoor.col, row: viaDoor.row }
          : this.spawnPoint();
    this.player.setTilePos(start.col, start.row);
    if (woke) {
      // 자던 자리에서 기지개 켜고 일어난다. 자동으로 작업하던 자리면 그대로 앉아 있는다
      const seat = st.wakeAt!.seated ? this.map.seats.find((s) => s.col === st.wakeAt!.col && s.row === st.wakeAt!.row) : undefined;
      useGameStore.setState({ arrivedVia: null, wakeAt: null });
      if (seat) this.sitAt(seat);
      else this.player.setPose('stand', st.wakeAt!.facing);
    }
    if (viaDoor) {
      this.player.setPose('stand', viaDoor.angle);
      useGameStore.setState({ arrivedVia: null });
      this.doorReadyAt = this.time.now + 1500;
    }
    // 로딩 화면은 새 장소가 다 그려진 뒤 잠깐 더 보였다가 걷힌다
    if (st.traveling) this.time.delayedCall(450, () => useGameStore.setState({ traveling: null }));
    if (viaStairs) {
      this.player.setPose('stand', -Math.PI / 2);
      useGameStore.setState({ arrivedVia: null });
      // 도착하자마자 다시 계단을 타지 않게 1.5초 쉬었다가
      this.stairsReadyAt = this.time.now + 1500;
    }
    this.player.setVisible(!st.spectator);

    this.seatMarker = this.add.graphics().setDepth(1e6);
    this.hoverMarker = this.add.graphics().setDepth(1e6 + 1);
    this.hoverLabel = this.add
      .text(0, 0, '앉기', { fontFamily: 'Galmuri11, sans-serif', fontSize: '11px', color: '#2a160c', backgroundColor: '#ffcf7a', padding: { x: 6, y: 3 }, resolution: 2 })
      .setOrigin(0.5, 1)
      .setDepth(1e6 + 2)
      .setVisible(false);
    // 작업 중 클릭으로 일어나려 할 때 뜨는 안내 (한 번 더 눌러야 일어남)
    this.leaveHint = this.add
      .text(0, 0, '한 번 더 누르면 일어나요', { fontFamily: 'Galmuri11, sans-serif', fontSize: '11px', color: '#f6ead8', backgroundColor: '#21170f', padding: { x: 6, y: 3 }, resolution: 2 })
      .setOrigin(0.5, 1)
      .setDepth(1e6 + 5)
      .setVisible(false);
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onHover(p.worldX, p.worldY));

    // 카메라는 고정: 카페 전체가 화면에 들어오게 맞춘다 (위아래 HUD 여백 포함)
    const cam = this.cameras.main;
    const fit = () => {
      const b = cafeBounds(this.map);
      const { width, height } = this.scale;
      this.narrow = width < 700;
      if (width < 700) {
        // 좁은 화면(폰): 전체를 맞추면 너무 작아서 확대하고, 캐릭터가 화면 가장자리에 가까워질 때만 따라간다
        cam.setZoom(Math.min(1.1, (height - 220) / b.h * 1.4));
        cam.startFollow(this.player, true, 0.06, 0.06);
        cam.setDeadzone(width * 0.45, height * 0.35);
        cam.setBounds(b.left - 40, b.top - 40, b.w + 80, b.h + 160);
        return;
      }
      cam.stopFollow();
      cam.removeBounds();
      const zoom = Math.min((width - 40) / b.w, (height - 120) / b.h, 2.2);
      this.baseZoom = zoom;
      this.zoomTarget = zoom;
      this.home = { x: b.cx, y: b.cy + 10 / zoom };
      cam.setZoom(zoom);
      cam.centerOn(this.home.x, this.home.y);
    };
    fit();
    this.scale.on('resize', fit);
    // 스케일 매니저는 게임 전체 것이라, 씬이 다시 시작할 때 리스너가 쌓이지 않게 뗀다
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off('resize', fit));
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.scale.off('resize', fit));

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({ up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT, w: K.W, a: K.A, s: K.S, d: K.D, e: K.E }, false) as typeof this.keys;
    const typing = () => useGameStore.getState().typing || isTextField(document.activeElement);
    this.keys.e.on('down', () => !typing() && this.sitNear());
    // 짧게 톡 눌러도 한 걸음은 움직이게: 누른 순간부터 최소 140ms는 눌린 것으로 친다
    for (const k of ['up', 'down', 'left', 'right', 'w', 'a', 's', 'd'] as const) {
      this.keys[k].on('down', () => !typing() && (this.tapUntil[k] = this.time.now + 140));
    }

    // 클릭 = 이동, 드래그 = 화면 이동(확대했을 때), 휠/트랙패드 = 부드러운 확대·축소
    let down: { x: number; y: number; sx: number; sy: number } | null = null;
    let dragging = false;
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      down = { x: p.x, y: p.y, sx: this.cameras.main.scrollX, sy: this.cameras.main.scrollY };
      dragging = false;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!down || !p.isDown || this.narrow) return;
      if (!dragging && Math.hypot(p.x - down.x, p.y - down.y) > 6) dragging = true;
      if (dragging) {
        const cam = this.cameras.main;
        cam.setScroll(down.sx - (p.x - down.x) / cam.zoom, down.sy - (p.y - down.y) / cam.zoom);
        this.clampScroll();
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      // 고양이·어항·메뉴를 누른 거면 Interactions 가 처리하고 여기서는 걷지 않는다.
      // (오브젝트 pointerup 의 stopPropagation 만으로는 부족: topOnly 라 위에 겹친 캐릭터가 클릭을 가져가거나
      //  누르는 사이 고양이가 걸어가 버리면 고양이에 이벤트가 안 가고 씬 pointerup 만 온다)
      if (!dragging && !useGameStore.getState().spectator && !this.clickHook?.(p)) this.onClick(p.worldX, p.worldY);
      down = null;
      dragging = false;
    });
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      // 핀치/Ctrl+휠은 크롬 확대용이라 카페 확대에 쓰지 않는다
      if (this.narrow || (p.event as WheelEvent | undefined)?.ctrlKey) return;
      this.zoomTarget = Phaser.Math.Clamp(this.zoomTarget * Math.exp(-dy * 0.0018), this.baseZoom, this.baseZoom * 2.6);
      this.zoomAnchor = { x: p.x, y: p.y };
    });
    // 처음 뜰 때 부드럽게
    this.cameras.main.fadeIn(600, 13, 8, 20);

    // React 상태 구독
    this.unsub.push(
      useGameStore.subscribe((s, prev) => {
        if (s.appearance !== prev.appearance || s.name !== prev.name || s.equipped !== prev.equipped) this.player.setLook(s.appearance, s.name, s.equipped);
        if (s.locked && !prev.locked && !this.seat) this.goToNearestSeat();
        if (s.myBubble !== prev.myBubble) this.player.setBubble(s.myBubble);
        if (s.tag !== prev.tag) this.player.setTag(s.tag);
        if (s.spectator !== prev.spectator) this.player.setVisible(!s.spectator);
        if (s.typing !== prev.typing) {
          // 입력창에 친 글자가 이동·앉기 키로 새지 않게 (눌린 채로 남은 키도 풀어 준다)
          kb.enabled = !s.typing;
          kb.resetKeys();
        }
      }),
      useRoomStore.subscribe(() => this.syncRemotes(this.withSleepers())),
      useMembersStore.subscribe(() => this.syncRemotes(this.withSleepers())),
    );
    this.syncRemotes(this.withSleepers());
    this.player.setBubble(st.myBubble);
    kb.enabled = !st.typing;
    const onSit = () => this.sitNear();
    const onRestart = () => this.scene.restart();
    gameEvents.on('restartScene', onRestart);
    const onGoSeat = () => this.goToNearestSeat();
    gameEvents.on('sit', onSit);
    gameEvents.on('goSeat', onGoSeat);
    // 월드 이동 (P): 광장 / 우리 반 카페 / 2층 라운지
    const onTravel = (to: Floor) => to !== this.map.floor && (to === 0 || this.myCafe() || useGameStore.getState().visitCafe) && this.travel(to, to === 2 ? 'stairs' : 'door');
    gameEvents.on('travel', onTravel);
    gameEvents.on('cafeOrdered', this.onOrdered);
    // game.destroy() 는 SHUTDOWN 없이 DESTROY 만 보낸다. 둘 다 정리해야 죽은 씬이 구독을 계속 받지 않는다.
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.unsub.forEach((u) => u());
      this.unsub = [];
      gameEvents.off('sit', onSit);
      gameEvents.off('goSeat', onGoSeat);
      gameEvents.off('travel', onTravel);
      gameEvents.off('cafeOrdered', this.onOrdered);
      gameEvents.off('restartScene', onRestart);
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, cleanup);

    this.publish(true);
    // 공부 중에 새로고침했으면 바로 자리로 간다
    if (st.locked) this.goToNearestSeat();
  }

  update(time: number, delta: number) {
    const { locked, spectator } = useGameStore.getState();
    const dt = delta / 1000;
    this.updateZoom(dt);
    this.updateBarista(time, delta);
    if (this.leaveHint.visible && this.time.now > this.leaveArmedUntil) this.leaveHint.setVisible(false);
    const nowMs = Date.now();
    for (const cat of this.cats) cat.update(nowMs);
    if (spectator) {
      this.updateRemotes(delta);
      return;
    }

    // 키보드: 화면 기준 위/아래/왼/오 → 타일 축
    let sx = 0;
    let sy = 0;
    const k = this.keys;
    // 채팅 등 입력창에 글을 쓰는 중이면 키보드로 움직이지 않는다
    const typing = useGameStore.getState().typing || isTextField(document.activeElement);
    const held = (name: keyof typeof this.keys) => !typing && (k[name].isDown || time < (this.tapUntil[name] ?? 0));
    if (held('up') || held('w')) sy -= 1;
    if (held('down') || held('s')) sy += 1;
    if (held('left') || held('a')) sx -= 1;
    if (held('right') || held('d')) sx += 1;

    if ((sx || sy) && !typing) {
      // 작업 중에 움직이면 자동으로 쉬기 (타이머 멈춤)
      if (locked) this.requestBreak();
      this.path = [];
      this.pendingSeat = null;
      this.arrival = null; // 키보드로 움직이면 고양이·어항으로 가던 것도 취소
      this.standUp();
      // 화면 위 = (-1,-1), 오른쪽 = (+1,-1)
      let dc = sx + sy;
      let dr = sy - sx;
      const len = Math.hypot(dc, dr);
      dc /= len;
      dr /= len;
      this.moveBy(dc * SPEED * dt, dr * SPEED * dt);
      this.player.setPose('walk', facingFromDelta(dc, dr, this.player.angle));
    } else if (this.path.length) {
      this.followPath(dt);
    } else if (this.player.pose === 'walk') {
      this.player.setPose('stand');
    }
    this.checkArrival();

    if (this.seat) {
      // 2층 라운지는 쉬는 곳: 앉으면 엎드려 잔다
      const want = this.map.floor === 2 ? (this.seat.rest ?? 'sleep') : locked ? 'work' : 'sit';
      if (this.player.pose !== want) this.player.setPose(want, this.seat.facing);
    }
    this.updateAct();
    this.player.tick(delta);
    this.updateRemotes(delta);
    this.syncSeatItems(locked);
    this.checkExit(sx, sy);
    this.updateSeatHint();
    // 움직이는 동안 자주 기록해야 친구 화면에 늦지 않게 보인다 (실제 전송은 usePresence 가 묶어서)
    if (time - this.lastPublish > 50) this.publish();
  }

  /**
   * 동작(춤·기타 등): 서 있거나(앉아서 되는 동작이면 앉아서) 가만히 있는 동안만 이어지고,
   * 움직이거나 자세가 안 맞거나 시간이 다 되면 끝난다
   */
  private updateAct() {
    const act = useGameStore.getState().act;
    const a = liveAct(act, Date.now());
    const ok = a && !this.path.length && shownAct(this.player.pose, a) ? a : null;
    if (act && !ok) this.stopAct();
    this.player.setAct(ok);
  }

  private stopAct() {
    if (useGameStore.getState().act) useGameStore.setState({ act: null });
  }

  // ── 이동 ────────────────────────────────────────────────
  private heightAt = (col: number, row: number) => this.map?.heights[Math.floor(row)]?.[Math.floor(col)] ?? 0;

  /** 막힌 칸이 아니고, 지금 서 있는 칸과 높이 차가 계단 한 칸 이하여야 갈 수 있다 */
  private isFree(col: number, row: number) {
    const c = Math.floor(col);
    const r = Math.floor(row);
    if (this.map.blocked[r]?.[c] !== false) return false;
    // 소파·벤치 칸엔 걸어 들어가지 않는다 (앉을 때만). 그 칸에 서 있으면 빠져나오는 건 된다
    if (this.map.soft[r]?.[c] && (c !== Math.floor(this.player.col) || r !== Math.floor(this.player.row))) return false;
    return Math.abs(this.heightAt(c, r) - this.heightAt(this.player.col, this.player.row)) <= STEP_HEIGHT;
  }

  /** 축별로 따로 움직여서 벽에 비비며 미끄러지게 한다 */
  private moveBy(dc: number, dr: number) {
    const { col, row } = this.player;
    const pad = 0.22;
    let nc = col + dc;
    let nr = row;
    if (!this.isFree(nc + Math.sign(dc) * pad, nr - pad) || !this.isFree(nc + Math.sign(dc) * pad, nr + pad) || this.hitsOther(nc, nr)) nc = col;
    nr = row + dr;
    if (!this.isFree(nc - pad, nr + Math.sign(dr) * pad) || !this.isFree(nc + pad, nr + Math.sign(dr) * pad) || this.hitsOther(nc, nr)) nr = row;
    this.player.setTilePos(nc, nr);
  }

  private followPath(dt: number) {
    const next = this.path[0]!;
    const tc = next.col;
    const tr = next.row;
    const dc = tc - this.player.col;
    const dr = tr - this.player.row;
    const dist = Math.hypot(dc, dr);
    const step = SPEED * dt;
    // 앞에 사람이 있으면 부딪혀 멈추고, 돌아가는 길을 다시 찾는다
    const ahead = { c: this.player.col + (dc / (dist || 1)) * Math.min(step + 0.2, dist), r: this.player.row + (dr / (dist || 1)) * Math.min(step + 0.2, dist) };
    if (this.hitsOther(ahead.c, ahead.r)) {
      this.player.setPose('stand', facingFromDelta(dc, dr, this.player.angle));
      if (this.time.now - this.lastRepath > 500 && this.finalGoal) {
        this.lastRepath = this.time.now;
        const { goal, seat } = this.finalGoal;
        this.walkTo(goal, seat);
      }
      return;
    }
    if (dist <= step) {
      this.player.setTilePos(tc, tr);
      this.path.shift();
      if (!this.path.length && this.pendingSeat) {
        const seat = this.pendingSeat;
        this.pendingSeat = null;
        this.sitAt(seat);
        return;
      }
    } else {
      this.player.setTilePos(this.player.col + (dc / dist) * step, this.player.row + (dr / dist) * step);
    }
    this.player.setPose(this.path.length || dist > step ? 'walk' : 'stand', facingFromDelta(dc, dr, this.player.angle));
  }

  private walkTo(goal: Tile, seat: Seat | null = null, exact?: Tile) {
    // 소파·벤치에 앉아 있었으면 일어나며 내려설 칸에서 출발한다
    const start = (this.seat && this.stepOffSpot()) || { col: Math.floor(this.player.col), row: Math.floor(this.player.row) };
    const tiles =
      findPath(this.withSoft(this.blockedWithPeople(goal), start, goal), start, goal, 6000, this.map.heights, STEP_HEIGHT) ??
      findPath(this.withSoft(this.map.blocked.map((row) => row.slice()), start, goal), start, goal, 6000, this.map.heights, STEP_HEIGHT);
    if (!tiles) return false;
    this.finalGoal = { goal, seat };
    this.stopAct();
    this.standUp();
    const pts = tiles.map((t) => ({ col: t.col + 0.5, row: t.row + 0.5 }));
    // 바닥을 누른 거면 그 지점까지 정확히 간다
    if (exact && !seat && pts.length) pts[pts.length - 1] = exact;
    if (exact && !seat && !pts.length) pts.push(exact);
    const path = this.smooth(pts);
    this.path = path;
    this.pendingSeat = seat;
    if (!path.length && seat) {
      this.sitAt(seat);
      this.pendingSeat = null;
    }
    return true;
  }

  /**
   * 고양이·어항 앞으로 가기: goal 칸까지 걸어가서(exact 지점) 길이 끝나면 onArrive.
   * 다른 클릭과 똑같이 작업 중이면 쉬기를 요청하고 자리에서 일어난다 (walkTo).
   * 길이 없으면 false. 다른 곳을 누르거나 키보드로 움직이면 콜백 없이 취소된다.
   */
  private approach(goal: Tile, exact: Tile, onArrive: () => void) {
    if (useGameStore.getState().locked) this.requestBreak();
    if (!this.walkTo(goal, null, exact)) return false;
    this.pendingPortal = null;
    this.exitPending = false;
    this.arrival = { goal, cb: onArrive };
    return true;
  }

  private cancelApproach() {
    if (!this.arrival) return;
    this.arrival = null;
    this.path = [];
  }

  /** approach 로 가던 길이 끝났으면 콜백. 목표가 바뀌었으면(다른 이동) 조용히 취소 */
  private checkArrival() {
    const a = this.arrival;
    if (!a) return;
    if (this.finalGoal?.goal !== a.goal) {
      this.arrival = null;
      return;
    }
    if (this.path.length) return;
    this.arrival = null;
    a.cb();
  }

  private lastBreakRequest = 0;
  private lastRepath = 0;
  /** 작업 중 자리를 뜨면 React 쪽에서 세션을 '쉬기'로 바꾼다 (중복 요청 방지) */
  private requestBreak() {
    if (this.time.now - this.lastBreakRequest < 3000) return;
    this.lastBreakRequest = this.time.now;
    gameEvents.emit('leaveWhileWorking');
  }

  private onClick(wx: number, wy: number) {
    // 바리스타·카운터를 누르면 커피 받기 (앞까지 걸어가서 도착하면 내준다)
    if (this.tryCoffee(wx, wy)) return;
    // 작업 중엔 클릭으로 자리를 뜰 때 한 번 더 눌러야 일어난다 (실수로 나가지는 것 방지). 키보드 이동은 그대로.
    if (this.seat && useGameStore.getState().locked) {
      if (this.time.now > this.leaveArmedUntil) {
        this.leaveArmedUntil = this.time.now + 2600;
        this.showLeaveHint();
        return;
      }
      this.leaveArmedUntil = 0;
      this.leaveHint.setVisible(false);
    }
    if (useGameStore.getState().locked) this.requestBreak();
    const goal = this.pickTile(wx, wy);
    const portal = this.portalAt(goal);
    if (portal) {
      // 문 앞까지 걸어가서 들어간다
      const mid = Math.floor((portal.range[0] + portal.range[1]) / 2);
      const midF = (portal.range[0] + portal.range[1]) / 2;
      const end = this.map.cols - 1;
      const at = portal.side === 'col0' ? { col: 0, row: mid } : portal.side === 'colEnd' ? { col: end, row: mid } : { col: mid, row: 0 };
      this.walkTo(at, null, portal.side === 'col0' ? { col: 0.5, row: midF } : portal.side === 'colEnd' ? { col: end + 0.5, row: midF } : { col: midF, row: 0.5 });
      this.pendingPortal = portal;
      this.exitPending = true;
      return;
    }
    this.pendingPortal = null;
    if (this.isStairs(goal)) {
      this.walkTo({ col: this.map.stairsGate.cols[0], row: this.map.rows - 1 }, null, { col: this.map.stairsGate.cols[0] + 1, row: this.map.rows - 0.6 });
      this.exitPending = true;
      return;
    }
    this.exitPending = false;
    const seat = this.seatAt(goal);
    if (seat && !this.takenSeats().has(seat.id)) {
      this.walkTo({ col: seat.col, row: seat.row }, seat);
      return;
    }
    this.walkTo(goal, null, this.pickPoint(wx, wy));
  }

  /** 작업 중 '한 번 더 누르면 일어나요' 안내를 캐릭터 위에 띄운다 */
  private showLeaveHint() {
    const p = project(this.player.col * UNIT, this.player.row * UNIT, 62);
    this.leaveHint.setPosition(p.x, p.y).setVisible(true);
  }

  /** 바리스타가 잠깐 말한다 (커피 내줄 때) */
  private baristaSay(text: string) {
    const b = this.barista;
    if (!b) return;
    b.setBubble({ text });
    this.time.delayedCall(2400, () => this.barista?.setBubble(null));
  }

  /** 카운터 앞(작업 통로) 설 칸: 누른 col 에 가까운 빈 칸 */
  private counterFront(nearCol: number): Tile | null {
    const col0 = Math.round(Phaser.Math.Clamp(nearCol, 9, 16));
    for (const row of [2, 3]) {
      for (let d = 0; d <= 7; d++) {
        for (const c of d === 0 ? [col0] : [col0 + d, col0 - d]) {
          if (c < 9 || c > 16) continue;
          if (this.map.blocked[row]?.[c] === false && !this.map.seats.some((s) => s.col === c && s.row === row)) return { col: c, row };
        }
      }
    }
    return null;
  }

  /** 바리스타나 카운터를 눌렀나 → 커피 받기. 앞까지 걸어가서 도착하면 serveCoffee */
  private tryCoffee(wx: number, wy: number): boolean {
    const b = this.barista;
    if (!b || !this.map.barista) return false;
    const t = this.pickTile(wx, wy);
    const onCounter = t.row <= 1 && t.col >= 9 && t.col <= 16;
    const onBarista = Math.abs(wx - b.x) <= 16 && wy >= b.y - 48 && wy <= b.y + 8;
    if (!onCounter && !onBarista) return false;
    const front = this.counterFront(onBarista ? b.col : t.col);
    if (!front) return true; // 커피 영역은 맞지만 설 곳이 없으면 이동만 막는다
    this.approach({ col: front.col, row: front.row }, { col: front.col + 0.5, row: front.row + 0.12 }, () => this.serveCoffee());
    return true;
  }

  /** 카운터 앞에 도착: 바리스타가 주문을 받고 메뉴판이 열린다 (React CafeMenu). 주문은 서버가 코인을 받는다 */
  private serveCoffee() {
    const b = this.barista;
    if (!b) return;
    const now = this.time.now;
    b.setPose('work', 'pr');
    this.baristaTask.busyUntil = now + 2500;
    this.player.setPose('stand', Math.atan2(b.row - this.player.row, b.col - this.player.col));
    if (now < this.coffeeReadyAt) return; // 연타 방지
    this.coffeeReadyAt = now + 800;
    this.baristaSay('주문하시겠어요?');
    gameEvents.emit('openCafeMenu');
  }

  /** 주문이 끝났다 (React → 씬): 바리스타가 바삐 만들고, 잠시 뒤 내 머리 위로 그 메뉴가 떠오른다 */
  private onOrdered = (itemId: MenuId) => {
    const b = this.barista;
    const item = MENU_BY_ID[itemId];
    if (!b || !item) return;
    b.setPose('work', 'pr');
    this.baristaTask.busyUntil = this.time.now + 2500;
    this.time.delayedCall(650, () => {
      if (!this.player || this.exited) return;
      this.baristaSay(`${item.label} 나왔어요`);
      this.popCoffee(itemId);
    });
  };

  /** 머리 위로 주문한 메뉴(복셀)가 잠깐 떠오른다. 따뜻한 음료는 김이 피어오른다 */
  private popCoffee(itemId: MenuId) {
    if (!this.textures.exists('dot')) {
      const d = this.make.graphics({ x: 0, y: 0 }, false);
      d.fillStyle(0xffffff, 1).fillCircle(4, 4, 4);
      d.generateTexture('dot', 8, 8);
      d.destroy();
    }
    const p = project(this.player.col * UNIT, this.player.row * UNIT, 56);
    const g = this.add.graphics().setDepth(1e6 + 6);
    // 컵 자리(4.5 x 4.5) 기준 폴리곤을 가운데 맞추고 크게
    fillPolys(g, treatPreviewPolys(itemId), 0, 0);
    g.setScale(2.2).setPosition(p.x, p.y + 6);
    this.tweens.add({ targets: g, y: p.y - 8, duration: 1800, ease: 'Sine.easeOut' });
    const hot = itemId === 'latte' || itemId === 'chocoLatte';
    if (!hot) {
      this.tweens.add({ targets: g, alpha: 0, delay: 1900, duration: 450, onComplete: () => g.destroy() });
      return;
    }
    const steam = this.add
      .particles(p.x, p.y - 18, 'dot', {
        lifespan: 850,
        speedY: { min: -18, max: -10 },
        speedX: { min: -4, max: 4 },
        scale: { start: 0.45, end: 1.3 },
        alpha: { start: 0.32, end: 0 },
        frequency: 120,
        tint: 0xfff4e6,
        blendMode: 'ADD',
      })
      .setDepth(1e6 + 6);
    this.tweens.add({ targets: steam, y: p.y - 34, duration: 1800, ease: 'Sine.easeOut' });
    this.time.delayedCall(1500, () => steam.stop());
    this.tweens.add({ targets: g, alpha: 0, delay: 1900, duration: 450, onComplete: () => { g.destroy(); steam.destroy(); } });
  }

  private updateBarista(time: number, delta: number) {
    const b = this.barista;
    if (!b) return;
    const t = this.baristaTask;
    const dx = t.target - b.col;
    if (Math.abs(dx) > 0.03) {
      const step = Math.sign(dx) * Math.min(Math.abs(dx), 1.2 * (delta / 1000));
      b.setTilePos(b.col + step, b.row);
      if (b.pose !== 'walk') b.setPose('walk', dx > 0 ? 0 : Math.PI);
    } else if (b.pose === 'walk') {
      // 도착하면 카운터를 보고 손을 바쁘게 (에스프레소 추출, 포장, 계산)
      b.setPose('work', 'pr');
      t.busyUntil = time + 3500 + Math.random() * 4500;
    } else if (time > t.busyUntil) {
      const spots = [10.2, 11.4, 12.6, 13.3, 9.6].filter((x) => Math.abs(x - b.col) > 0.5);
      t.target = spots[Math.floor(Math.random() * spots.length)]!;
    }
    b.tick(delta);
  }

  /** 휠 확대·축소를 부드럽게: 커서 아래 지점이 제자리에 있도록 하면서 목표 배율로 다가간다 */
  private updateZoom(dt: number) {
    if (this.narrow) return;
    const cam = this.cameras.main;
    const z = cam.zoom;
    if (Math.abs(this.zoomTarget - z) > 0.0005) {
      const next = z + (this.zoomTarget - z) * Math.min(1, dt * 12);
      const a = this.zoomAnchor ?? { x: cam.width / 2, y: cam.height / 2 };
      const before = cam.getWorldPoint(a.x, a.y);
      cam.setZoom(next);
      cam.preRender();
      const after = cam.getWorldPoint(a.x, a.y);
      cam.scrollX += before.x - after.x;
      cam.scrollY += before.y - after.y;
      this.clampScroll();
    }
    // 끝까지 축소하면 원래 구도로 천천히 돌아온다
    if (this.zoomTarget <= this.baseZoom * 1.001) {
      const mid = cam.getWorldPoint(cam.width / 2, cam.height / 2);
      const k = Math.min(1, dt * 6);
      cam.scrollX += (this.home.x - mid.x) * k;
      cam.scrollY += (this.home.y - mid.y) * k;
    }
  }

  /** 확대했을 때 카페 밖으로 너무 나가지 않게 */
  private clampScroll() {
    const cam = this.cameras.main;
    const b = cafeBounds(this.map);
    const mid = cam.getWorldPoint(cam.width / 2, cam.height / 2);
    const cx = Phaser.Math.Clamp(mid.x, b.left, b.right);
    const cy = Phaser.Math.Clamp(mid.y, b.top, b.bottom);
    cam.scrollX += cx - mid.x;
    cam.scrollY += cy - mid.y;
  }

  /** 화면 좌표 → 타일. 높은 곳(다락)은 그 높이만큼 올려서 다시 맞춰 본다 */
  private pickTile(wx: number, wy: number): Tile {
    for (const z of [48, 36, 24, 12]) {
      const t = screenToTile(wx, wy + z);
      const c = Math.floor(t.col);
      const r = Math.floor(t.row);
      if (this.heightAt(c, r) === z) return { col: c, row: r };
    }
    const t = screenToTile(wx, wy);
    return { col: Math.floor(t.col), row: Math.floor(t.row) };
  }

  /** 화면 좌표 → 바닥 위 정확한 지점 (실수 타일 좌표) */
  private pickPoint(wx: number, wy: number): Tile {
    const t = this.pickTile(wx, wy);
    const z = this.heightAt(t.col, t.row);
    const p = screenToTile(wx, wy + z);
    return { col: Phaser.Math.Clamp(p.col, t.col + 0.25, t.col + 0.75), row: Phaser.Math.Clamp(p.row, t.row + 0.25, t.row + 0.75) };
  }

  /** a → b 직선으로 막힘 없이 갈 수 있나 (벽·가구·높이 차) */
  private lineClear(a: Tile, b: Tile) {
    const d = Math.hypot(b.col - a.col, b.row - a.row);
    const n = Math.max(1, Math.ceil(d / 0.12));
    let prevH = this.heightAt(a.col, a.row);
    for (let i = 1; i <= n; i++) {
      const c = a.col + ((b.col - a.col) * i) / n;
      const r = a.row + ((b.row - a.row) * i) / n;
      for (const [oc, or] of [[0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2]] as const) {
        const tc = Math.floor(c + oc);
        const tr = Math.floor(r + or);
        if (this.map.blocked[tr]?.[tc] !== false) return false;
        // 지름길도 소파·벤치를 가로지르지 않게 (출발·도착 칸은 괜찮다)
        const end = (t: Tile) => Math.floor(t.col) === tc && Math.floor(t.row) === tr;
        if (this.map.soft[tr]?.[tc] && !end(a) && !end(b)) return false;
      }
      const h = this.heightAt(c, r);
      if (Math.abs(h - prevH) > STEP_HEIGHT) return false;
      prevH = h;
    }
    return true;
  }

  /** 칸 단위 경로를 직선으로 펴서 최단 거리로 걷게 한다 */
  private smooth(pts: Tile[]): Tile[] {
    const out: Tile[] = [];
    let cur: Tile = { col: this.player.col, row: this.player.row };
    let i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.lineClear(cur, pts[j]!)) j--;
      out.push(pts[j]!);
      cur = pts[j]!;
      i = j + 1;
    }
    return out;
  }


  /** 앞쪽 칸막이에 난 계단 (계단 자체나 그 앞 칸) */
  private isStairs(t: Tile) {
    const [c0, c1] = this.map.stairsGate.cols;
    return t.col >= c0 && t.col <= c1 && t.row >= this.map.rows - 1 && t.row <= this.map.rows + 4;
  }

  /** 의자 칸이나 그 앞 책상 칸이면 그 자리 */
  private seatAt(t: Tile): Seat | null {
    return (
      this.map.seats.find((s) => s.col === t.col && s.row === t.row) ??
      this.map.seats.find((s) => {
        const [dc, dr] = FACING_DELTA[s.facing];
        return s.col + dc === t.col && s.row + dr === t.row;
      }) ??
      null
    );
  }

  /** 의자에 마우스를 올리면 앉을 수 있다는 표시 */
  private onHover(wx: number, wy: number) {
    if (useGameStore.getState().spectator) return;
    const tile = this.pickTile(wx, wy);
    // 턴테이블 위: 음악 (문과 같은 이름표를 쓴다)
    if (this.turntable?.contains(wx, wy)) {
      if (this.hoverSeat) chairRegistry.get(this.hoverSeat.id)?.(false);
      this.hoverSeat = null;
      this.hoverMarker.clear();
      this.hoverLabel.setText('음악').setPosition(this.turntable.top.x, this.turntable.top.y).setVisible(true);
      this.input.setDefaultCursor('pointer');
      this.hoverDoor = true;
      return;
    }
    // 문 위: 어디로 가는 문인지
    const portal = this.portalAt(tile);
    if (portal) {
      const mid = (portal.range[0] + portal.range[1]) / 2;
      const top =
        portal.side === 'col0'
          ? project(0.5 * UNIT, mid * UNIT, 96)
          : portal.side === 'colEnd'
            ? project(this.map.cols * UNIT, mid * UNIT, 124)
            : project(mid * UNIT, 0.5 * UNIT, 96);
      this.hoverLabel.setText(portal.label).setPosition(top.x, top.y).setVisible(true);
      this.input.setDefaultCursor('pointer');
      this.hoverDoor = true;
      return;
    }
    if (this.hoverDoor) {
      this.hoverDoor = false;
      this.hoverLabel.setText('앉기').setVisible(false);
      this.input.setDefaultCursor('default');
    }
    const seat = this.seatAt(tile);
    const ok = seat && seat.id !== this.seat?.id && !this.takenSeats().has(seat.id) ? seat : null;
    if (ok === this.hoverSeat) return;
    if (this.hoverSeat) chairRegistry.get(this.hoverSeat.id)?.(false);
    this.hoverSeat = ok;
    this.hoverMarker.clear();
    this.hoverLabel.setVisible(!!ok);
    this.input.setDefaultCursor(ok ? 'pointer' : 'default');
    if (!ok) return;
    const z = this.heightAt(ok.col, ok.row);
    const top = project((ok.col + 0.5) * UNIT, (ok.row + 0.5) * UNIT, z + 34);
    this.hoverLabel.setPosition(top.x, top.y);
    // 의자가 있으면 의자를 노랗게, 소파처럼 의자가 없는 자리는 바닥에 테두리
    const chair = chairRegistry.get(ok.id);
    if (chair) {
      chair(true);
      return;
    }
    const pts = [0, 1, 2, 3].map((i) => {
      const [x, y] = [[0, 0], [1, 0], [1, 1], [0, 1]][i]!;
      const v = project((ok.col + 0.08 + x! * 0.84) * UNIT, (ok.row + 0.08 + y! * 0.84) * UNIT, z);
      return v;
    });
    this.hoverMarker.fillStyle(0xffcf7a, 0.22).fillPoints(pts, true);
    this.hoverMarker.lineStyle(2, 0xffcf7a, 0.9).strokePoints(pts, true);
  }

  /** 처음 들어오는 자리: 입구 칸과 그 주변 빈칸 중 하나 (모두 한 점에 겹쳐 생기지 않게) */
  private spawnPoint() {
    const { col, row } = this.map.spawn;
    const near: Tile[] = [];
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) if (this.map.blocked[row + dr]?.[col + dc] === false) near.push({ col: col + dc, row: row + dr });
    const t = near[Math.floor(Math.random() * near.length)] ?? { col, row };
    return { col: t.col + 0.3 + Math.random() * 0.4, row: t.row + 0.3 + Math.random() * 0.4 };
  }

  /** 이 층에서 자고 있는 사람들 (나 포함): 고양이가 가끔 옆에 가 본다 */
  private sleepingPeople() {
    const rest = (p: string) => p === 'sleep' || p === 'lie' || p === 'lean';
    const out: { id: string; col: number; row: number }[] = [];
    for (const [uid, r] of this.remotes) if (rest(r.sprite.pose)) out.push({ id: uid, col: r.sprite.col, row: r.sprite.row });
    if (this.player && rest(this.player.pose)) out.push({ id: 'me', col: this.player.col, row: this.player.row });
    return out;
  }

  // ── 다른 사람과 부딪히기 ─────────────────────────────────
  private static readonly BODY = 0.55; // 두 사람 중심 사이 최소 거리 (타일)

  /**
   * 가려는 곳이 다른 사람과 너무 가깝고, 지금보다 더 가까워지는 경우만 막는다.
   * 이미 겹쳐 있으면(같은 입구로 동시에 들어오는 등) 멀어지는 쪽으로는 갈 수 있어야 갇히지 않는다.
   */
  private hitsOther(col: number, row: number) {
    const { col: pc, row: pr } = this.player;
    for (const { sprite } of this.remotes.values()) {
      const next = Math.hypot(sprite.col - col, sprite.row - row);
      if (next < WorldScene.BODY && next < Math.hypot(sprite.col - pc, sprite.row - pr) - 1e-3) return true;
    }
    return false;
  }

  /** 다른 사람이 서 있는 칸은 막힌 것으로 보고 길을 찾는다 (목적지와 내가 서 있는 칸은 예외) */
  /** 소파·벤치 칸을 막힌 칸으로 (지금 선 칸과 목적지 칸만 빼고): 가구를 밟고 지나가지 않게 */
  private withSoft(b: boolean[][], start: Tile, goal: Tile) {
    this.map.soft.forEach((row, r) =>
      row.forEach((soft, c) => {
        if (soft && !(c === start.col && r === start.row) && !(c === goal.col && r === goal.row)) b[r]![c] = true;
      }),
    );
    return b;
  }

  private blockedWithPeople(goal: Tile) {
    const b = this.map.blocked.map((row) => row.slice());
    const mc = Math.floor(this.player.col);
    const mr = Math.floor(this.player.row);
    for (const { sprite } of this.remotes.values()) {
      const c = Math.floor(sprite.col);
      const r = Math.floor(sprite.row);
      if ((c !== goal.col || r !== goal.row) && (c !== mc || r !== mr) && b[r]?.[c] === false) b[r]![c] = true;
    }
    return b;
  }

  // ── 자리 ────────────────────────────────────────────────
  private nearestSeat(maxDist = Infinity): Seat | null {
    let best: Seat | null = null;
    let bd = maxDist;
    const taken = this.takenSeats();
    for (const s of this.map.seats) {
      if (taken.has(s.id)) continue;
      const d = Math.hypot(s.col + 0.5 - this.player.col, s.row + 0.5 - this.player.row);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  private sitNear() {
    if (this.seat) return;
    const s = this.nearestSeat(SEAT_REACH);
    if (s) this.walkTo({ col: s.col, row: s.row }, s);
  }

  private goToNearestSeat() {
    if (this.seat) return;
    const s = this.nearestSeat();
    if (s) this.walkTo({ col: s.col, row: s.row }, s);
  }

  /** 여러 칸짜리 앉는 가구(벤치·소파)에 앉으면, 그 가구 맨 앞 칸보다 살짝 위에 그릴 만큼의 깊이 보정 */
  private seatDepthBias(col: number, row: number) {
    const c = Math.floor(col);
    const r = Math.floor(row);
    if (!this.map.soft[r]?.[c]) return 0;
    const f = this.map.furniture.find((f) => c >= f.col && c < f.col + f.w && r >= f.row && r < f.row + f.d);
    if (!f || f.w * f.d < 2) return 0;
    return depthOf(f.col + f.w - 0.5, f.row + f.d - 0.5) - depthOf(c + 0.5, r + 0.5) + 2;
  }

  private sitAt(seat: Seat) {
    this.seat = seat;
    this.path = [];
    this.player.setTilePos(seat.col + 0.5, seat.row + 0.5);
    this.player.setDepthBias(this.seatDepthBias(seat.col, seat.row));
    this.player.setPose('sit', seat.facing);
    this.publish(true);
    // 앉으면 작업 시작 (React 쪽에서 세션 시작/재개)
    gameEvents.emit('seated', seat.zone);
  }

  /** 소파·벤치 칸에 있으면 내려설 칸: 바라보는 쪽(앞) 먼저, 없으면 가까운 빈칸. 가구 칸이 아니면 null */
  private stepOffSpot(): Tile | null {
    const c = Math.floor(this.player.col);
    const r = Math.floor(this.player.row);
    if (!this.map.soft[r]?.[c]) return null;
    const front = { pc: [1, 0], nc: [-1, 0], pr: [0, 1], nr: [0, -1] }[this.seat?.facing ?? 'pr'] ?? [0, 1];
    const dirs = [front, [0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    return (
      dirs
        .map(([dc, dr]) => ({ col: c + dc!, row: r + dr! }))
        .find((t) => this.map.blocked[t.row]?.[t.col] === false && !this.map.soft[t.row]?.[t.col]) ?? null
    );
  }

  private standUp() {
    if (!this.seat) return;
    // 소파·벤치에서 일어나면 가구 밖 바로 옆 칸으로 내려선다 (가구 안에 선 채로 겹쳐 보이지 않게). 앉은 방향을 알아야 해서 자리를 비우기 전에 고른다
    const out = this.stepOffSpot();
    this.seat = null;
    this.player.setDepthBias(0);
    this.leaveArmedUntil = 0;
    this.leaveHint?.setVisible(false);
    this.player.setPose('stand');
    if (out) this.player.setTilePos(out.col + 0.5, out.row + 0.5);
    this.publish(true);
  }

  private updateSeatHint() {
    this.seatMarker.clear();
    const near = this.seat ? null : this.nearestSeat(SEAT_REACH);
    if (useGameStore.getState().nearSeatId !== (near?.id ?? null)) useGameStore.setState({ nearSeatId: near?.id ?? null });
    if (!near) return;
    const pts = [0, 1, 2, 3].map((i) => {
      const [x, y] = [[0, 0], [1, 0], [1, 1], [0, 1]][i]!;
      return project((near.col + 0.15 + x! * 0.7) * UNIT, (near.row + 0.15 + y! * 0.7) * UNIT);
    });
    const a = 0.5 + 0.3 * Math.sin(this.time.now / 200);
    this.seatMarker.lineStyle(2, 0xffe27a, a).strokePoints(pts, true);
  }

  private publish(force = false) {
    this.lastPublish = this.time.now;
    // 자리 비움(자동 수면·자동 작업) 중에는 바깥에서 정한 자리를 덮어쓰지 않는다
    if (useGameStore.getState().away) return;
    const col = Math.floor(this.player.col);
    const row = Math.floor(this.player.row);
    const prev = useGameStore.getState();
    const seatId = this.seat?.id ?? null;
    const pos = { col: this.player.col, row: this.player.row, facing: this.player.facing, angle: this.player.angle, pose: this.player.pose };
    const moved =
      Math.abs(prev.pos.col - pos.col) > 0.01 ||
      Math.abs(prev.pos.row - pos.row) > 0.01 ||
      prev.pos.angle !== pos.angle ||
      prev.pos.pose !== pos.pose;
    if (moved) useGameStore.setState({ pos });
    if (!force && prev.player.col === col && prev.player.row === row && prev.seatId === seatId) return;
    useGameStore.setState({ player: { col, row }, seatId, zone: this.seat?.zone ?? null });
  }

  /** 계단 쪽으로 걸어가면(누른 경우 도착하면) 다른 층으로. 문은 장식이라 나가지 않는다 */
  private checkExit(sx: number, sy: number) {
    if (this.exited) return;
    const { col, row } = this.player;
    const arrived = this.exitPending && !this.path.length;
    // 문: 그 벽 쪽으로 밀거나, 눌러서 도착하면 들어간다
    if (this.time.now >= this.doorReadyAt)
      for (const pt of this.map.portals) {
        const inZone =
          pt.side === 'col0'
            ? col < 0.9 && row > pt.range[0] && row < pt.range[1]
            : pt.side === 'colEnd'
              ? col > this.map.cols - 0.9 && row > pt.range[0] && row < pt.range[1]
              : row < 0.9 && col > pt.range[0] && col < pt.range[1];
        if (!inZone) continue;
        // 그 문 쪽으로 미는 중 (col0: -col, colEnd: +col, row0: -row)
        const pushing = (sx || sy) && (pt.side === 'col0' ? sx + sy < 0 : pt.side === 'colEnd' ? sx + sy > 0 : sy - sx < 0);
        if ((arrived && this.pendingPortal === pt) || pushing) {
          this.usePortal(pt);
          return;
        }
      }
    const [c0, c1] = this.map.stairsGate.cols;
    if (this.time.now < this.stairsReadyAt) return;
    if (row > this.map.rows - 0.85 && col >= c0 && col <= c1 + 1) {
      const pushing = (sx || sy) && sy - sx > 0; // +row 쪽(계단)으로 미는 중
      if (arrived || pushing) {
        this.exited = true;
        this.player.setPose('walk', Math.PI / 2);
        const to = this.map.stairsGate.to;
        cameFrom = this.map.floor;
        this.cameras.main.fadeOut(500, 10, 6, 4);
        this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
          useGameStore.setState({ floor: to, arrivedVia: 'stairs', seatId: null, zone: null });
          this.scene.restart();
        });
      }
    }
  }

  // ── 문·월드 이동 ────────────────────────────────────────
  /** 우리 반 카페 id (어드민이 정해 주기 전엔 null: 광장만) */
  private myCafe(): string | null {
    const c = useAuthStore.getState().profile?.classId;
    // 예전 구조의 반 id 처럼 지금 없는 반이면 반 없음으로 본다
    return isCafeId(c) ? c : null;
  }

  /** 이 칸이 문(앞)이면 그 문 */
  private portalAt(t: Tile): Portal | null {
    for (const pt of this.map.portals) {
      if (pt.side === 'col0' && t.col <= 0 && t.row + 1 > pt.range[0] && t.row < pt.range[1]) return pt;
      if (pt.side === 'row0' && t.row <= 0 && t.col + 1 > pt.range[0] && t.col < pt.range[1]) return pt;
      if (pt.side === 'colEnd' && t.col >= this.map.cols - 1 && t.col <= this.map.cols && t.row + 1 > pt.range[0] && t.row < pt.range[1]) return pt;
    }
    return null;
  }

  /** 문으로 들어왔을 때 설 자리: 그 문 바로 앞, 문에서 멀어지는 쪽을 본다 */
  private doorArrival(): { col: number; row: number; angle: number } | null {
    // 광장에선 방금 나온 카페(어드민이 다른 반에 갔다 왔으면 그 반) 문 앞
    const from = useGameStore.getState().visitCafe ?? this.myCafe();
    const ok = (p: Portal) => !p.cafe || p.cafe === from;
    // 방금 있던 곳으로 이어진 문이 있으면 그 문 앞 (1층: 회의룸에서 오면 오른쪽 문, 광장에서 오면 왼쪽 문). 반이 없으면 광장 기본 자리
    const mine = this.map.portals.find((p) => p.to === cameFrom && ok(p)) ?? this.map.portals.find(ok);
    if (!mine) return null;
    const mid = (mine.range[0] + mine.range[1]) / 2;
    if (mine.side === 'colEnd') return { col: this.map.cols - 1.3, row: mid, angle: Math.PI };
    return mine.side === 'col0' ? { col: 1.3, row: mid, angle: 0 } : { col: mid, row: 1.3, angle: Math.PI / 2 };
  }

  private usePortal(pt: Portal) {
    this.pendingPortal = null;
    this.exitPending = false;
    const admin = useAuthStore.getState().admin;
    if (pt.cafe && pt.cafe !== this.myCafe() && !admin) {
      // 다른 반 카페: 문 앞에서 돌아선다
      this.doorReadyAt = this.time.now + 1500;
      this.path = [];
      this.player.setTilePos(pt.side === 'col0' ? 1.1 : this.player.col, pt.side === 'row0' ? 1.1 : this.player.row);
      this.player.setBubble({ text: this.myCafe() ? `${pt.label}는 그 반만 들어갈 수 있어요` : '아직 반이 없어요. 어드민이 정해 주면 열려요' });
      this.time.delayedCall(2200, () => this.player?.setBubble(useGameStore.getState().myBubble));
      return;
    }
    // 광장의 카페 문으로 들어가면: 우리 반이면 방문 아님, 어드민이 다른 반 문으로 들어가면 그 반 방문
    if (pt.cafe) useGameStore.setState({ visitCafe: pt.cafe !== this.myCafe() ? pt.cafe : null });
    this.travel(pt.to, 'door');
  }

  /** 다른 장소로: 화면을 어둡게 하고 로딩 화면을 띄운 뒤 그 장소로 다시 만든다 */
  private travel(to: Floor, via: 'door' | 'stairs') {
    if (this.exited) return;
    this.exited = true;
    this.path = [];
    if (useGameStore.getState().locked) this.requestBreak();
    cameFrom = this.map.floor;
    useGameStore.setState({ traveling: to === 0 ? '광장' : to === 2 ? '2층 라운지' : to === 3 ? '회의룸' : '우리 반 카페' });
    this.cameras.main.fadeOut(350, 10, 6, 4);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      useGameStore.setState({ floor: to, arrivedVia: via, seatId: null, zone: null });
      this.scene.restart();
    });
  }

  // ── 앉은 자리 소품 ──────────────────────────────────────
  private syncSeatItems(meWorking: boolean) {
    const want = new Map<string, { working: boolean; desk: Desk }>();
    if (this.map.floor === 2) meWorking = false;
    if (this.seat && isWorkFloor(this.map.floor)) want.set(this.seat.id, { working: meWorking, desk: useGameStore.getState().desk });
    for (const { state } of this.remotes.values()) {
      if (!isWorkFloor(this.map.floor)) break; // 광장 벤치·2층에는 노트북을 놓지 않는다 (1층·회의룸만)
      if (state.pose !== 'sit' && state.pose !== 'work') continue; // 자는 사람(2층)은 소품 없음
      // 자리 id 대신 실제로 앉은 위치의 자리를 쓴다 (맵 버전이 다른 클라이언트가 있어도 소품이 엉뚱한 곳에 안 생기게)
      const c = Math.floor(state.col);
      const r = Math.floor(state.row);
      const seat = this.map.seats.find((s) => s.col === c && s.row === r);
      if (seat) want.set(seat.id, { working: state.state === 'studying', desk: normalizeDesk(state.desk) });
    }
    for (const [id, item] of this.seatItems) {
      if (!want.has(id)) {
        // 일어나면 살짝 사라진다
        this.tweens.add({ targets: item.g, alpha: 0, duration: 200, onComplete: () => item.g.destroy() });
        this.seatItems.delete(id);
      }
    }
    for (const [id, { working, desk }] of want) {
      const key = `${working ? 1 : 0}|${desk.laptop}|${desk.drink}|${desk.deco ?? ''}|${desk.treat ?? ''}`;
      const cur = this.seatItems.get(id);
      if (cur && cur.key === key) continue;
      const seat = this.map.seats.find((s) => s.id === id);
      if (!seat) continue;
      const { polys, depthCol, depthRow, depthBias } = seatItemPolys(this.map, seat, working, desk);
      const g = cur?.g ?? this.add.graphics();
      g.clear();
      fillPolys(g, polys);
      g.setDepth(depthOf(depthCol, depthRow) + 3 + depthBias);
      if (!cur) {
        // 앉으면 소품이 톡 하고 생긴다
        g.setAlpha(0).setY(-6);
        this.tweens.add({ targets: g, alpha: 1, y: 0, duration: 260, ease: 'Back.easeOut' });
      }
      this.seatItems.set(id, { g, key });
    }
  }

  // ── 멀티플레이 ──────────────────────────────────────────
  private takenSeats(): Set<string> {
    const set = new Set<string>();
    for (const { state } of this.remotes.values()) {
      if (!['sit', 'work', 'sleep', 'lie', 'lean'].includes(state.pose)) continue;
      const seat = this.map.seats.find((s) => s.col === Math.floor(state.col) && s.row === Math.floor(state.row));
      if (seat) set.add(seat.id);
    }
    return set;
  }

  /** 접속자 + (2층이면) 접속 안 한 우리 반 친구들이 자는 모습 */
  private withSleepers(): Record<string, PresenceState> {
    const others = useRoomStore.getState().others;
    if (this.map.floor !== 2) return others;
    return { ...sleepersFor(useMembersStore.getState().members, others, useAuthStore.getState().uid), ...others };
  }

  private syncRemotes(others: Record<string, PresenceState>) {
    for (const [uid, r] of this.remotes) {
      if (!others[uid]) {
        r.sprite.destroy();
        this.remotes.delete(uid);
      }
    }
    const myFloor = this.map.floor;
    for (const [uid, r] of this.remotes) {
      if ((others[uid]?.floor ?? 1) !== myFloor) {
        r.sprite.destroy();
        this.remotes.delete(uid);
      }
    }
    for (const [uid, state] of Object.entries(others)) {
      if ((state.floor ?? 1) !== myFloor) continue;
      // 화면이 뜨기 전 처음 값 (0,0) 을 보낸 예전 버전: 벽 모서리에 떠 보이니 그리지 않는다
      if (!state.col && !state.row) continue;
      const lookKey = JSON.stringify(state.appearance) + state.name + JSON.stringify(state.equipped ?? {});
      const r = this.remotes.get(uid);
      if (!r) {
        const sprite = new AvatarSprite(this, state.appearance, state.name, state.equipped);
        sprite.heightAt = this.heightAt;
        sprite.enableHover();
        sprite.setTag(state.tag);
        sprite.setTilePos(state.col, state.row);
        sprite.setPose(state.pose, state.angle ?? state.facing);
        const remote: Remote = { sprite, state, lookKey, buf: [], offset: Infinity, movedAt: 0, heading: 0, gap: 100, jitter: 20 };
        pushSample(remote, state);
        this.remotes.set(uid, remote);
      } else {
        if (r.lookKey !== lookKey) r.sprite.setLook(state.appearance, state.name, state.equipped);
        r.sprite.setTag(state.tag);
        if (r.state !== state) pushSample(r, state);
        r.state = state;
        r.lookKey = lookKey;
      }
    }
    // 내가 가려던 자리를 누가 먼저 앉았으면 포기
    if (this.pendingSeat && this.takenSeats().has(this.pendingSeat.id)) {
      this.pendingSeat = null;
      if (useGameStore.getState().locked) this.goToNearestSeat();
    }
  }

  /**
   * 친구 위치 재생: 받은 위치들을 보낸 시각대로 줄 세워 두고, 조금(INTERP_DELAY) 늦은 시점을
   * 앞뒤 두 위치 사이로 이어 그린다. 도착 간격이 들쭉날쭉해도 움직임이 일정하게 이어진다.
   */
  private updateRemotes(delta: number) {
    const now = Date.now();
    const refreshBubble = now - this.lastBubble > 500;
    if (refreshBubble) this.lastBubble = now;
    for (const r of this.remotes.values()) {
      const { sprite, state } = r;
      const at = sampleAt(r, now);
      const dc = at.col - sprite.col;
      const dr = at.row - sprite.row;
      const far = Math.hypot(dc, dr) > 4;
      // 내 맵에 그 자리에 의자가 없으면(다른 버전 클라이언트 등) 허공에 앉은 것처럼 보이지 않게 서 있는 걸로 그린다
      const hasSeat = this.map.seats.some((s) => s.col === Math.floor(state.col) && s.row === Math.floor(state.row));
      const resting = hasSeat && (state.pose === 'sleep' || state.pose === 'lie' || state.pose === 'lean');
      const seated = hasSeat && (state.pose === 'sit' || state.pose === 'work' || resting);
      if (far || seated) sprite.setTilePos(state.col, state.row);
      else sprite.setTilePos(at.col, at.row);
      const stepping = !seated && !far && at.dir !== null && Math.hypot(at.dir[0], at.dir[1]) > 0.005;
      if (stepping) {
        r.movedAt = now;
        r.heading = Math.atan2(at.dir![1], at.dir![0]);
      }
      // 다음 위치가 조금 늦게 와서 잠깐 멈춘 것처럼 보여도 걷는 모습은 유지한다 (걷기/서기 깜빡임 방지)
      const moving = !seated && now - r.movedAt < 220;
      const pose = resting ? state.pose : seated ? (state.state === 'studying' ? 'work' : 'sit') : moving ? 'walk' : 'stand';
      const angle = moving ? r.heading : (state.angle ?? FACING_ANGLE[state.facing]);
      sprite.setPose(pose, seated ? state.facing : angle);
      sprite.setDepthBias(seated ? this.seatDepthBias(state.col, state.row) : 0);
      // 동작은 멈춰 있을 때만. 시작 시각은 보낸 사람 시계라 내 시계로 바꿔서 본다 (박자는 내 화면에서 돌린다)
      const senderNow = Number.isFinite(r.offset) ? now - r.offset : now;
      sprite.setAct(moving ? null : liveAct(state.act, senderNow));
      sprite.tick(delta);
      if (refreshBubble) sprite.setBubble(bubbleFor(state, now));
    }
  }

}

const isTextField = (el: Element | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

// ── 친구 위치 재생 (보간) ────────────────────────────────
/**
 * 이만큼(ms) 늦은 시점을 그린다: 다음 위치가 도착할 여유. 사람마다 위치가 오는 간격·흔들림을 재서 정한다
 * (느리거나 들쭉날쭉한 네트워크, 예전 버전 클라이언트는 더 늦게 그리는 대신 끊기지 않게)
 */
const INTERP_MIN = 140;
const INTERP_MAX = 450;
/** 그래도 다음 위치가 늦으면 하던 방향으로 이만큼(ms)까지는 이어 간다 */
const EXTRAPOLATE_MAX = 100;

interface Sample {
  t: number;
  col: number;
  row: number;
}
interface Remote {
  sprite: AvatarSprite;
  state: PresenceState;
  lookKey: string;
  /** 보낸 시각 순서의 최근 위치들 */
  buf: Sample[];
  /** 내 시계 - 보낸 사람 시계 (+최소 지연). 보낸 시각을 내 시각으로 바꿀 때 쓴다 */
  offset: number;
  /** 마지막으로 움직인 시각과 방향 */
  movedAt: number;
  heading: number;
  /** 움직이는 동안 위치가 오는 평균 간격(ms)과 도착 흔들림(ms) */
  gap: number;
  jitter: number;
}

/** 이 사람을 얼마나 늦게 그릴지: 평균 간격 + 흔들림의 2배 + 여유 */
const delayOf = (r: Remote) => Math.max(INTERP_MIN, Math.min(INTERP_MAX, r.gap + r.jitter * 2 + 40));

function pushSample(r: Remote, s: PresenceState) {
  const local = Date.now();
  const t = typeof s.t === 'number' ? s.t : local;
  const last = r.buf[r.buf.length - 1];
  if (last && t < last.t) r.buf = []; // 상대가 새로고침해서 시계가 뒤로 감
  else if (last && t === last.t) {
    last.col = s.col;
    last.row = s.row;
    return;
  }
  // 가장 작은 차이를 따라가되, 천천히는 올라가게 (시계가 조금씩 어긋나도 따라잡는다)
  const o = local - t;
  const late = Number.isFinite(r.offset) ? Math.max(0, o - r.offset) : 0;
  r.offset = o < r.offset ? o : r.offset + (o - r.offset) * 0.02;
  const prev = r.buf[r.buf.length - 1];
  // 움직이는 중의 간격·흔들림을 천천히 따라간다 (멈춰 있던 긴 공백은 빼고)
  if (prev && t - prev.t < 1000 && (prev.col !== s.col || prev.row !== s.row)) {
    r.gap += (t - prev.t - r.gap) * 0.15;
    r.jitter += (late - r.jitter) * 0.15;
  }
  // 한동안 멈춰 있다가 움직이기 시작하면, 출발 직전까지는 제자리였다고 넣어 둔다 (긴 구간을 천천히 미끄러지지 않게)
  if (prev && t - prev.t > 300) r.buf.push({ t: t - 100, col: prev.col, row: prev.row });
  r.buf.push({ t, col: s.col, row: s.row });
  if (r.buf.length > 32) r.buf.splice(0, r.buf.length - 32);
}

/** 지금 그릴 위치와, 그 순간 움직이는 방향(멈춰 있으면 null) */
function sampleAt(r: Remote, now: number): { col: number; row: number; dir: [number, number] | null } {
  const b = r.buf;
  if (!b.length) return { col: r.state.col, row: r.state.row, dir: null };
  const rt = now - r.offset - delayOf(r);
  if (rt <= b[0]!.t) return { col: b[0]!.col, row: b[0]!.row, dir: null };
  for (let i = b.length - 1; i > 0; i--) {
    const a = b[i - 1]!;
    const c = b[i]!;
    if (rt < a.t) continue;
    if (rt > c.t) break;
    const k = (rt - a.t) / Math.max(1, c.t - a.t);
    return { col: a.col + (c.col - a.col) * k, row: a.row + (c.row - a.row) * k, dir: [c.col - a.col, c.row - a.row] };
  }
  const last = b[b.length - 1]!;
  const before = b[b.length - 2];
  const over = rt - last.t;
  // 마지막 구간의 속도로 잠깐 더 간다 (다음 위치가 오면 그 사이로 자연스럽게 이어진다)
  if (before && over < EXTRAPOLATE_MAX && last.t - before.t < 400 && (last.col !== before.col || last.row !== before.row)) {
    const k = over / Math.max(1, last.t - before.t);
    const dir: [number, number] = [last.col - before.col, last.row - before.row];
    return { col: last.col + dir[0] * k, row: last.row + dir[1] * k, dir };
  }
  return { col: last.col, row: last.row, dir: null };
}
