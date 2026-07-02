import Phaser from 'phaser';

export class TextureFactory {
  static create(scene: Phaser.Scene) {
    this.createBall(scene);
    this.createKeeperTextures(scene);
  }

  private static createBall(scene: Phaser.Scene) {
    const g = scene.add.graphics();
    g.fillStyle(0xffffff, 1).fillCircle(16, 16, 16);
    g.lineStyle(2, 0x111111, 1).strokeCircle(16, 16, 16);
    g.lineStyle(2, 0x111111, 1)
      .lineBetween(16, 1, 16, 31)
      .lineBetween(1, 16, 31, 16);
    g.generateTexture('ball', 32, 32);
    g.destroy();
  }

  private static createKeeperTextures(scene: Phaser.Scene) {
    this.roundedRect(scene, 'keeperTorso', 44, 56, 0x1f5cff, 0xffffff);
    this.roundedRect(scene, 'keeperShorts', 46, 28, 0x162e75, 0xffffff);
    this.roundedRect(scene, 'keeperLimb', 24, 72, 0xffd34d, 0x111111);
    this.roundedRect(scene, 'keeperGlove', 20, 50, 0xffffff, 0x111111);
    this.roundedRect(scene, 'keeperSock', 20, 50, 0xeeeeee, 0x111111);

    const g = scene.add.graphics();
    g.fillStyle(0xffc49a, 1).fillCircle(18, 18, 18);
    g.lineStyle(3, 0x3a2416, 1).strokeCircle(18, 18, 16);
    g.fillStyle(0x2b170e, 1).fillRect(7, 3, 22, 8);
    g.generateTexture('keeperHead', 36, 36);
    g.destroy();
  }

  private static roundedRect(scene: Phaser.Scene, key: string, w: number, h: number, color: number, stroke: number) {
    const g = scene.add.graphics();
    g.fillStyle(color, 1).fillRoundedRect(0, 0, w, h, Math.min(w, h) * 0.35);
    g.lineStyle(3, stroke, 1).strokeRoundedRect(1.5, 1.5, w - 3, h - 3, Math.min(w, h) * 0.35);
    g.generateTexture(key, w, h);
    g.destroy();
  }
}
