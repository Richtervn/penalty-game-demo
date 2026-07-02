import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config/gameConfig';
import { FieldRenderer } from '../managers/FieldRenderer';
import { GameManager } from '../managers/GameManager';
import { TextureFactory } from '../managers/TextureFactory';

export class PenaltyScene extends Phaser.Scene {
  private gameManager!: GameManager;

  constructor() {
    super('PenaltyScene');
  }

  preload() {
    TextureFactory.create(this);
  }

  create() {
    // DEBUG: tắt world bounds để ragdoll không bị đập vào wall vô hình khi test dive.
    this.matter.world.setBounds(0, 0, GAME_WIDTH, GAME_HEIGHT, 48, false, false, false, false);
    // Constraint iterations cao hơn giúp khớp ragdoll giữ đúng length, ít bị giãn.
    this.matter.world.engine.constraintIterations = 18;
    this.matter.world.engine.positionIterations = 12;
    this.matter.world.engine.velocityIterations = 8;
    FieldRenderer.draw(this);

    this.add.text(GAME_WIDTH / 2, 32, 'Penalty Ragdoll Keeper', {
      fontFamily: 'Arial Black, Arial',
      fontSize: '24px',
      color: '#ffffff',
      stroke: '#082211',
      strokeThickness: 5,
    }).setOrigin(0.5).setDepth(90);

    this.gameManager = new GameManager(this);
    this.gameManager.create();

    const loadingPage = document.getElementById('loading-page');
    loadingPage?.classList.add('hide');
    window.setTimeout(() => loadingPage?.remove(), 320);
  }

  update() {
    this.gameManager.update();
  }
}
