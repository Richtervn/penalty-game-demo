import Phaser from 'phaser';

export class Countdown {
  private text: Phaser.GameObjects.Text;

  constructor(private scene: Phaser.Scene) {
    this.text = scene.add.text(scene.scale.width / 2, 130, '', {
      fontFamily: 'Arial Black, Arial',
      fontSize: '92px',
      color: '#ffffff',
      stroke: '#102818',
      strokeThickness: 10,
    }).setOrigin(0.5).setDepth(100);
  }

  async start(seconds = 3): Promise<void> {
    this.text.setVisible(true);

    for (let n = seconds; n > 0; n -= 1) {
      await this.showNumber(n.toString());
    }

    await this.showNumber('SÚT!', 520);
    this.text.setVisible(false);
  }

  private showNumber(value: string, duration = 850) {
    return new Promise<void>((resolve) => {
      this.text.setText(value);
      this.text.setScale(0.55);
      this.text.setAlpha(0);

      this.scene.tweens.add({
        targets: this.text,
        scale: 1,
        alpha: 1,
        duration: 160,
        ease: 'Back.Out',
        yoyo: true,
        hold: duration - 320,
        onComplete: () => resolve(),
      });
    });
  }
}
