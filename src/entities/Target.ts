import Phaser from 'phaser';

export class Target {
  private circle: Phaser.GameObjects.Arc;
  private pulseTween?: Phaser.Tweens.Tween;

  constructor(private scene: Phaser.Scene, x: number, y: number) {
    this.circle = scene.add.circle(x, y, 18, 0xffffff, 0.12)
      .setStrokeStyle(3, 0xfff06a, 0.95)
      .setDepth(50);

    scene.add.circle(x, y, 4, 0xfff06a, 1).setDepth(51);

    this.pulseTween = scene.tweens.add({
      targets: this.circle,
      scale: 1.28,
      alpha: 0.65,
      duration: 550,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
  }

  moveTo(x: number, y: number) {
    this.circle.setPosition(x, y);
  }

  setVisible(visible: boolean) {
    this.circle.setVisible(visible);
  }

  destroy() {
    this.pulseTween?.stop();
    this.circle.destroy();
  }

  get position() {
    return new Phaser.Math.Vector2(this.circle.x, this.circle.y);
  }
}
