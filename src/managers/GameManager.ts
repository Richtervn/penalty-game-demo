import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config/gameConfig';
import { Ball } from '../entities/Ball';
import { PlanckRagdollKeeper } from '../entities/PlanckRagdollKeeper';
import { Target } from '../entities/Target';
import { Countdown } from '../ui/Countdown';

export class GameManager {
  private keeper!: PlanckRagdollKeeper;
  private ball!: Ball;
  private target!: Target;
  private countdown!: Countdown;
  private state: 'playing' | 'finished' = 'playing';
  private instruction!: Phaser.GameObjects.Text;

  constructor(private scene: Phaser.Scene) {}

  create() {
    // goalY=110, goalH=205, floor top = 110 + 205 + 18 = 333.
    // Ragdoll scale=0.45, foot offset = 116*0.45 ~= 52, nên anchor y ~= 281 để chân đứng trên floor.
    this.keeper = new PlanckRagdollKeeper(this.scene, GAME_WIDTH / 2, 281);
    this.ball = new Ball(this.scene, GAME_WIDTH / 2, GAME_HEIGHT - 92, GAME_WIDTH / 2 + 70, 210);
    this.target = new Target(this.scene, GAME_WIDTH / 2 + 88, 220);
    this.countdown = new Countdown(this.scene);

    this.instruction = this.scene.add.text(GAME_WIDTH / 2, GAME_HEIGHT - 38, 'DEBUG: chạm bất kỳ đâu để ragdoll bay tới đó', {
      fontFamily: 'Arial, sans-serif',
      fontSize: '17px',
      color: '#ffffff',
      align: 'center',
      stroke: '#0b321b',
      strokeThickness: 4,
      wordWrap: { width: GAME_WIDTH - 42 },
    }).setOrigin(0.5).setDepth(80);

    this.scene.input.on('pointerdown', this.handlePointerDown, this);
    this.startDebugRound();
  }

  update() {
    // GameManager là glue code: scene chỉ gọi update ở đây.
    // RagdollKeeper tự vẽ lớp skin/deform theo các body vật lý mỗi frame.
    this.keeper.update(this.scene.time.now, this.scene.game.loop.delta);
  }

  private startDebugRound() {
    // DEBUG MODE: bỏ countdown và không tự sút bóng.
    // Người dùng chạm đâu thì target tới đó, ragdoll bay tới đó để test physics.
    this.state = 'playing';
    this.instruction.setAlpha(1).setText('DEBUG: chạm bất kỳ đâu để ragdoll bay tới đó');
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer) {
    if (this.state === 'finished') {
      this.scene.scene.restart();
      return;
    }

    if (this.state !== 'playing') return;

    const targetX = Phaser.Math.Clamp(pointer.x, 0, GAME_WIDTH);
    const targetY = Phaser.Math.Clamp(pointer.y, 0, GAME_HEIGHT);
    this.target.moveTo(targetX, targetY);
    this.keeper.diveTo(this.target.position);
    this.instruction.setText('DEBUG: chạm tiếp để đổi hướng bay');
  }
}
