import Phaser from 'phaser';
import eruda from 'eruda';
import { GAME_CONFIG } from './config/gameConfig';
import { PenaltyScene } from './scenes/PenaltyScene';
import './style.css';

eruda.init();

new Phaser.Game({
  ...GAME_CONFIG,
  scene: [PenaltyScene],
});
