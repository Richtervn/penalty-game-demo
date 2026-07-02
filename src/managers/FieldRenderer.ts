import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config/gameConfig';

export class FieldRenderer {
  static draw(scene: Phaser.Scene) {
    const g = scene.add.graphics().setDepth(0);

    g.fillGradientStyle(0x2aaa5d, 0x2aaa5d, 0x147537, 0x147537, 1);
    g.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    for (let y = 0; y < GAME_HEIGHT; y += 90) {
      g.fillStyle(y % 180 === 0 ? 0x239b53 : 0x1f8d4b, 0.45);
      g.fillRect(0, y, GAME_WIDTH, 90);
    }

    this.drawGoal(scene);
  }

  private static drawGoal(scene: Phaser.Scene) {
    const goalX = 20;
    const goalY = 110;
    const goalW = GAME_WIDTH - 40;
    const goalH = 205;

    const g = scene.add.graphics().setDepth(4);
    g.lineStyle(10, 0xffffff, 1);
    g.strokeRect(goalX, goalY, goalW, goalH);

    g.lineStyle(1, 0xffffff, 0.28);
    for (let x = goalX + 24; x < goalX + goalW; x += 24) {
      g.lineBetween(x, goalY, x, goalY + goalH);
    }
    for (let y = goalY + 24; y < goalY + goalH; y += 24) {
      g.lineBetween(goalX, y, goalX + goalW, y);
    }

    g.lineStyle(5, 0xffffff, 0.65);
    g.strokeRoundedRect(8, 42, GAME_WIDTH - 16, 310, 22);

    // DEBUG: vẽ rõ collider 2 bên + thanh dưới để ragdoll có mặt đất chịu gravity.
    // Không tạo xà ngang để khỏi đập đầu khi test dive.
    const sideColliderW = GAME_WIDTH * 2;
    const sideColliderH = goalH + 52;
    const sideColliderY = goalY + goalH / 2 + 18;
    const floorColliderH = 26;
    const floorColliderW = GAME_WIDTH * 3;
    const floorColliderX = GAME_WIDTH / 2;
    const floorColliderY = goalY + goalH + floorColliderH / 2 + 18;
    const leftColliderX = -GAME_WIDTH * 2;
    const rightColliderX = GAME_WIDTH * 3;

    g.fillStyle(0xff3355, 0.2);
    g.fillRect(floorColliderX - floorColliderW / 2, floorColliderY - floorColliderH / 2, floorColliderW, floorColliderH);

    g.lineStyle(2, 0xff3355, 0.75);
    g.strokeRect(floorColliderX - floorColliderW / 2, floorColliderY - floorColliderH / 2, floorColliderW, floorColliderH);
    // Side colliders nằm xa ngoài màn hình để thủ môn bay off-screen được.
    g.lineStyle(2, 0xff3355, 0.35);
    g.strokeRect(leftColliderX - sideColliderW / 2, sideColliderY - sideColliderH / 2, sideColliderW, sideColliderH);
    g.strokeRect(rightColliderX - sideColliderW / 2, sideColliderY - sideColliderH / 2, sideColliderW, sideColliderH);

    scene.matter.add.rectangle(leftColliderX, sideColliderY, sideColliderW, sideColliderH, {
      isStatic: true,
      label: 'debug-left-goal-wall-far',
    });
    scene.matter.add.rectangle(rightColliderX, sideColliderY, sideColliderW, sideColliderH, {
      isStatic: true,
      label: 'debug-right-goal-wall-far',
    });
    scene.matter.add.rectangle(floorColliderX, floorColliderY, floorColliderW, floorColliderH, {
      isStatic: true,
      label: 'debug-goal-floor-wide',
    });
  }
}
