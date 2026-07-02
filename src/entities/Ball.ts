import Phaser from 'phaser';

export class Ball {
  private sprite: Phaser.Physics.Matter.Image;
  private startPosition: Phaser.Math.Vector2;
  private goalPosition: Phaser.Math.Vector2;
  private hasLaunched = false;

  constructor(
    private scene: Phaser.Scene,
    x: number,
    y: number,
    goalX: number,
    goalY: number,
  ) {
    this.startPosition = new Phaser.Math.Vector2(x, y);
    this.goalPosition = new Phaser.Math.Vector2(goalX, goalY);

    this.sprite = scene.matter.add.image(x, y, 'ball', undefined, {
      shape: { type: 'circle', radius: 16 },
      restitution: 0.75,
      frictionAir: 0.01,
      label: 'ball',
    });
    this.sprite.setCircle(16);
    this.sprite.setDisplaySize(32, 32);
    this.sprite.setDepth(20);
    this.sprite.setIgnoreGravity(true);
    this.sprite.setStatic(true);
  }

  launchToGoal() {
    if (this.hasLaunched) return;
    this.hasLaunched = true;

    this.sprite.setStatic(false);
    this.sprite.setIgnoreGravity(true);

    const direction = this.goalPosition.clone().subtract(this.startPosition);
    const distance = Math.max(direction.length(), 1);
    direction.normalize();

    const speed = Phaser.Math.Clamp(distance / 18, 18, 28);
    this.sprite.setVelocity(direction.x * speed, direction.y * speed);
    this.sprite.setAngularVelocity(0.3);
  }

  reset() {
    this.hasLaunched = false;
    this.sprite.setPosition(this.startPosition.x, this.startPosition.y);
    this.sprite.setVelocity(0, 0);
    this.sprite.setAngularVelocity(0);
    this.sprite.setStatic(true);
  }

  get gameObject() {
    return this.sprite;
  }
}
