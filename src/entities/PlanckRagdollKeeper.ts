import Phaser from 'phaser';
import { Box, Circle, RevoluteJoint, Vec2, World } from 'planck';
import { GAME_HEIGHT, GAME_WIDTH } from '../config/gameConfig';

type PartKey =
  | 'head'
  | 'chest'
  | 'pelvis'
  | 'leftUpperArm'
  | 'leftForearm'
  | 'rightUpperArm'
  | 'rightForearm'
  | 'leftUpperLeg'
  | 'leftLowerLeg'
  | 'rightUpperLeg'
  | 'rightLowerLeg';

type BodyInfo = {
  body: any;
  w: number;
  h: number;
  color: number;
  isCircle?: boolean;
};

type JointInfo = {
  joint: any;
  name: string;
};

const PPM = 50;
const BODY_COLOR = 0xffd34d;
const SHIRT_COLOR = 0x1f5cff;
const SHORTS_COLOR = 0x162e75;
const GLOVE_COLOR = 0xffffff;
const SOCK_COLOR = 0xeeeeee;
const OUTLINE_COLOR = 0x111111;
const DEBUG_RAGDOLL = true;

export class PlanckRagdollKeeper {
  private readonly scale = 0.45;
  private world: any;
  private bodies = new Map<PartKey, BodyInfo>();
  private joints: JointInfo[] = [];
  private graphics: Phaser.GameObjects.Graphics;
  private standUpEvent?: Phaser.Time.TimerEvent;
  private isDiving = false;
  private isRecovering = false;
  private recoveryElapsed = 0;
  private lastDiveSign: 1 | -1 = 1;
  private readonly recoveryDuration = 2.2;
  private accumulator = 0;

  constructor(private scene: Phaser.Scene, private x: number, private y: number) {
    this.graphics = scene.add.graphics().setDepth(32);
    this.world = new World({ gravity: Vec2(0, 0) });
    this.createStaticGoalColliders();
    this.createRagdoll();
    this.lockStandingPose();
    this.draw();
  }

  update(_time: number, delta: number) {
    const dt = Math.min(delta / 1000, 1 / 30);
    this.accumulator += dt;

    while (this.accumulator >= 1 / 60) {
      this.applyJointDamping();
      if (this.isRecovering) {
        this.applyStandUpForces(1 / 60);
      }
      this.world.step(1 / 60, 10, 8);
      this.accumulator -= 1 / 60;
    }

    this.draw();
  }

  diveTo(target: Phaser.Math.Vector2) {
    if (this.isDiving || this.isRecovering) return;
    this.isDiving = true;

    const chest = this.getBody('chest');
    const chestPx = this.toPixels(chest.getPosition());
    const direction = target.clone().subtract(new Phaser.Math.Vector2(chestPx.x, chestPx.y));
    const sign = direction.x >= 0 ? 1 : -1;
    this.lastDiveSign = sign;
    const distance = Math.max(direction.length(), 1);
    direction.normalize();

    // Joints của Box2D lưu local anchor tại lúc tạo. Nếu đổi pose tay nhưng giữ joints
    // từ standing pose, solver sẽ kéo tay bật về anchor cũ ngay frame sau.
    // Vì vậy rebuild joints theo đúng pose bắt bóng trước khi thả dynamic.
    this.clearJoints();
    const diveAnchors = this.layoutCatchDivePose(sign, direction);
    this.createJoints(diveAnchors);
    this.world.setGravity(Vec2(0, -4.4));
    this.setAllDynamic();

    // Đơn giản: chỉ dùng Box2D/Planck. Không scripted phase, không kinematic animation.
    // Set vận tốc ban đầu, sau đó để revolute joints + gravity tự xử lý.
    const speed = Phaser.Math.Clamp(distance / 70, 3.0, 5.8);
    const vx = sign * speed;
    const vy = Phaser.Math.Clamp(-direction.y * speed + 2.2, 0.8, 4.2);

    this.bodies.forEach(({ body }, key) => {
      const lead = this.getSimpleDiveLead(key);
      body.setLinearVelocity(Vec2(vx * lead.x, vy + lead.y));
      body.setAngularVelocity(sign * -0.38 * lead.spin);
    });

    this.standUpEvent?.remove(false);
    // Thân nghiêng nhanh hơn một chút ở frame đầu.
    this.getBody('chest').setAngularVelocity(sign * -0.55);
    this.getBody('pelvis').setAngularVelocity(sign * -0.45);

    // Bỏ động tác đứng dậy: sau 3s reset về tư thế thủ môn ban đầu.
    this.standUpEvent = this.scene.time.delayedCall(3000, () => this.standUp());
  }

  reset() {
    this.standUp();
  }

  private standUp() {
    this.isDiving = false;
    this.isRecovering = false;
    this.standUpEvent?.remove(false);
    this.standUpEvent = undefined;
    this.world.setGravity(Vec2(0, 0));
    this.clearJoints();
    this.layoutStandingPose();
    this.createJoints(this.getStandingJoints());
    this.lockStandingPose();
  }

  private startStandUpRecovery() {
    this.isDiving = false;
    this.isRecovering = true;
    this.recoveryElapsed = 0;
    this.standUpEvent?.remove(false);
    this.standUpEvent = undefined;

    const chestPx = this.toPixels(this.getBody('chest').getPosition());
    // Đứng dậy tại chỗ đã ngã, không teleport về vị trí ban đầu.
    this.x = Phaser.Math.Clamp(chestPx.x, 65, 325);
    this.world.setGravity(Vec2(0, -2.2));
    this.setAllDynamic();
  }

  private finishStandUpRecovery() {
    this.isRecovering = false;
    this.world.setGravity(Vec2(0, 0));
    this.clearJoints();
    this.layoutStandingPose();
    this.createJoints(this.getStandingJoints());
    this.lockStandingPose();
  }

  private createStaticGoalColliders() {
    // Khớp với FieldRenderer: floor top ~=333px, wall trái/phải ngoài goal.
    const wallWidthPx = GAME_WIDTH * 2;
    const floorWidthPx = GAME_WIDTH * 3;
    const floorCenter = this.toWorld(GAME_WIDTH / 2, 346);
    // Wall inner edges nằm ngoài screen rất xa: left ~= -390px, right ~= 780px.
    // Như vậy thủ môn có thể bay off-screen trước khi đụng collider.
    const leftCenter = this.toWorld(-GAME_WIDTH * 2, 230);
    const rightCenter = this.toWorld(GAME_WIDTH * 3, 230);

    const floor = this.world.createBody({ type: 'static', position: Vec2(floorCenter.x, floorCenter.y) });
    floor.createFixture(Box(floorWidthPx / PPM / 2, 0.26), { friction: 0.9 });

    const left = this.world.createBody({ type: 'static', position: Vec2(leftCenter.x, leftCenter.y) });
    left.createFixture(Box(wallWidthPx / PPM / 2, 2.55), { friction: 0.7 });

    const right = this.world.createBody({ type: 'static', position: Vec2(rightCenter.x, rightCenter.y) });
    right.createFixture(Box(wallWidthPx / PPM / 2, 2.55), { friction: 0.7 });
  }

  private createRagdoll() {
    const j = this.getStandingJoints();

    this.addCircle('head', j.head.x, j.head.y, this.s(16), 0xffc49a);
    this.addBox('chest', j.chest.x, j.chest.y, this.s(46), this.s(58), 0, SHIRT_COLOR);
    this.addBox('pelvis', j.pelvis.x, j.pelvis.y, this.s(48), this.s(30), 0, SHORTS_COLOR);

    this.addSegment('leftUpperArm', j.leftShoulder, j.leftElbow, this.s(16), BODY_COLOR);
    this.addSegment('leftForearm', j.leftElbow, j.leftHand, this.s(17), GLOVE_COLOR);
    this.addSegment('rightUpperArm', j.rightShoulder, j.rightElbow, this.s(16), BODY_COLOR);
    this.addSegment('rightForearm', j.rightElbow, j.rightHand, this.s(17), GLOVE_COLOR);
    this.addSegment('leftUpperLeg', j.leftHip, j.leftKnee, this.s(19), BODY_COLOR);
    this.addSegment('leftLowerLeg', j.leftKnee, j.leftFoot, this.s(17), SOCK_COLOR);
    this.addSegment('rightUpperLeg', j.rightHip, j.rightKnee, this.s(19), BODY_COLOR);
    this.addSegment('rightLowerLeg', j.rightKnee, j.rightFoot, this.s(17), SOCK_COLOR);

    this.createJoints(j);
  }

  private addBox(key: PartKey, xPx: number, yPx: number, wPx: number, hPx: number, angleDeg: number, color: number) {
    const p = this.toWorld(xPx, yPx);
    const body = this.world.createBody({
      type: 'dynamic',
      position: Vec2(p.x, p.y),
      angle: -Phaser.Math.DegToRad(angleDeg),
    });

    body.createFixture(Box(wPx / PPM / 2, hPx / PPM / 2), {
      density: 1,
      friction: 0.65,
      restitution: 0.02,
      filterGroupIndex: -7,
    });

    this.bodies.set(key, { body, w: wPx, h: hPx, color });
  }

  private addCircle(key: PartKey, xPx: number, yPx: number, rPx: number, color: number) {
    const p = this.toWorld(xPx, yPx);
    const body = this.world.createBody({ type: 'dynamic', position: Vec2(p.x, p.y) });

    body.createFixture(Circle(rPx / PPM), {
      density: 0.65,
      friction: 0.65,
      restitution: 0.02,
      filterGroupIndex: -7,
    });

    this.bodies.set(key, { body, w: rPx * 2, h: rPx * 2, color, isCircle: true });
  }

  private addSegment(key: PartKey, a: { x: number; y: number }, b: { x: number; y: number }, thicknessPx: number, color: number) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const angleDeg = Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90;
    this.addBox(key, (a.x + b.x) / 2, (a.y + b.y) / 2, thicknessPx, len, angleDeg, color);
  }

  private clearJoints() {
    for (const { joint } of this.joints) {
      this.world.destroyJoint(joint);
    }
    this.joints = [];
  }

  private createJoints(j: Record<string, { x: number; y: number }>) {
    this.addJoint('neck', 'chest', 'head', j.neck, -30, 30, 2.2);
    this.addJoint('spine', 'chest', 'pelvis', j.spine, -28, 28, 3.0);
    this.addJoint('leftShoulder', 'chest', 'leftUpperArm', j.leftShoulder, -180, 180, 1.2);
    this.addJoint('leftElbow', 'leftUpperArm', 'leftForearm', j.leftElbow, -170, 170, 0.9);
    this.addJoint('rightShoulder', 'chest', 'rightUpperArm', j.rightShoulder, -180, 180, 1.2);
    this.addJoint('rightElbow', 'rightUpperArm', 'rightForearm', j.rightElbow, -170, 170, 0.9);
    this.addJoint('leftHip', 'pelvis', 'leftUpperLeg', j.leftHip, -75, 95, 2.2);
    this.addJoint('leftKnee', 'leftUpperLeg', 'leftLowerLeg', j.leftKnee, -10, 135, 1.8);
    this.addJoint('rightHip', 'pelvis', 'rightUpperLeg', j.rightHip, -95, 75, 2.2);
    this.addJoint('rightKnee', 'rightUpperLeg', 'rightLowerLeg', j.rightKnee, -135, 10, 1.8);
  }

  private addJoint(
    name: string,
    a: PartKey,
    b: PartKey,
    anchorPx: { x: number; y: number },
    lowerDeg: number,
    upperDeg: number,
    motorTorque: number,
  ) {
    const anchor = this.toWorld(anchorPx.x, anchorPx.y);
    const joint = this.world.createJoint(new RevoluteJoint({
      enableLimit: true,
      lowerAngle: Phaser.Math.DegToRad(lowerDeg),
      upperAngle: Phaser.Math.DegToRad(upperDeg),
      enableMotor: true,
      motorSpeed: 0,
      maxMotorTorque: motorTorque,
      collideConnected: false,
    }, this.getBody(a), this.getBody(b), Vec2(anchor.x, anchor.y)));

    this.joints.push({ joint, name });
  }

  private applyJointDamping() {
    for (const { joint } of this.joints) {
      joint.enableMotor(true);
      joint.setMotorSpeed(-joint.getJointSpeed() * 0.22);
      joint.setMaxMotorTorque(this.isRecovering ? 10.0 : this.isDiving ? 0.7 : 8.0);
    }
  }

  private applyStandUpForces(dt: number) {
    this.recoveryElapsed += dt;
    const t = Phaser.Math.Clamp(this.recoveryElapsed / this.recoveryDuration, 0, 1);
    const strength = Phaser.Math.Linear(16, 34, Phaser.Math.Easing.Sine.InOut(t));
    const damping = 5.5;
    // Đứng dậy theo 2 stage:
    // 1) thu người dậy nhưng DUỖI CHÂN RA TRƯỚC như goalkeeper đang ngồi dậy.
    // 2) mới kéo người lên standing pose.
    const targets = t < 0.55 ? this.getLegsForwardRecoveryTargets() : this.getStandingBodyTargets();

    this.bodies.forEach(({ body }, key) => {
      const target = targets.get(key);
      if (!target) return;

      const pos = body.getPosition();
      const vel = body.getLinearVelocity();
      const dx = target.x - pos.x;
      const dy = target.y - pos.y;
      const mass = Math.max(body.getMass(), 0.001);

      // PD force: kéo từng body part về standing pose tại vị trí ngã, không setTransform tức thời.
      body.applyForceToCenter(Vec2((dx * strength - vel.x * damping) * mass, (dy * strength - vel.y * damping) * mass), true);

      const angleError = this.normalizeRadians(target.angle - body.getAngle());
      body.applyTorque((angleError * 18 - body.getAngularVelocity() * 4.5) * mass, true);
    });

    if (t >= 1) {
      this.finishStandUpRecovery();
    }
  }

  private getLegsForwardRecoveryTargets() {
    const chestPx = this.toPixels(this.getBody('chest').getPosition());
    const floorY = 333;
    const sign = this.lastDiveSign;
    const baseX = Phaser.Math.Clamp(this.x, 70, 320);
    const hipY = floorY - this.s(28);
    const chestY = floorY - this.s(82);

    const targets = new Map<PartKey, { x: number; y: number; angle: number }>();
    const setBox = (key: PartKey, xPx: number, yPx: number, angleDeg: number) => {
      const p = this.toWorld(xPx, yPx);
      targets.set(key, { x: p.x, y: p.y, angle: -Phaser.Math.DegToRad(angleDeg) });
    };
    const setSegment = (key: PartKey, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      setBox(key, (a.x + b.x) / 2, (a.y + b.y) / 2, Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90);
    };

    // Torso ngồi dậy, đầu trên thân.
    setBox('pelvis', baseX, hipY, sign * 8);
    setBox('chest', Phaser.Math.Linear(chestPx.x, baseX, 0.6), chestY, sign * 6);
    setBox('head', baseX, chestY - this.s(42), sign * 3);

    // Tay chống nhẹ xuống phía trước để cảm giác đang đứng dậy.
    const leftShoulder = { x: baseX - this.s(22), y: chestY - this.s(18) };
    const leftElbow = { x: baseX - this.s(42), y: floorY - this.s(36) };
    const leftHand = { x: baseX - this.s(56), y: floorY - this.s(8) };
    const rightShoulder = { x: baseX + this.s(22), y: chestY - this.s(18) };
    const rightElbow = { x: baseX + this.s(42), y: floorY - this.s(36) };
    const rightHand = { x: baseX + this.s(56), y: floorY - this.s(8) };
    setSegment('leftUpperArm', leftShoulder, leftElbow);
    setSegment('leftForearm', leftElbow, leftHand);
    setSegment('rightUpperArm', rightShoulder, rightElbow);
    setSegment('rightForearm', rightElbow, rightHand);

    // Hai chân DUỖI RA TRƯỚC trên mặt sân, không co ngược dưới người.
    const leftHip = { x: baseX - this.s(12), y: hipY + this.s(5) };
    const leftKnee = { x: baseX + sign * this.s(45), y: floorY - this.s(14) };
    const leftFoot = { x: baseX + sign * this.s(88), y: floorY - this.s(10) };
    const rightHip = { x: baseX + this.s(12), y: hipY + this.s(5) };
    const rightKnee = { x: baseX + sign * this.s(48), y: floorY - this.s(23) };
    const rightFoot = { x: baseX + sign * this.s(92), y: floorY - this.s(20) };
    setSegment('leftUpperLeg', leftHip, leftKnee);
    setSegment('leftLowerLeg', leftKnee, leftFoot);
    setSegment('rightUpperLeg', rightHip, rightKnee);
    setSegment('rightLowerLeg', rightKnee, rightFoot);

    return targets;
  }

  private getStandingBodyTargets() {
    const j = this.getStandingJoints();
    const targets = new Map<PartKey, { x: number; y: number; angle: number }>();
    const setBox = (key: PartKey, xPx: number, yPx: number, angleDeg: number) => {
      const p = this.toWorld(xPx, yPx);
      targets.set(key, { x: p.x, y: p.y, angle: -Phaser.Math.DegToRad(angleDeg) });
    };
    const setSegment = (key: PartKey, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      setBox(key, (a.x + b.x) / 2, (a.y + b.y) / 2, Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90);
    };

    setBox('head', j.head.x, j.head.y, 0);
    setBox('chest', j.chest.x, j.chest.y, 0);
    setBox('pelvis', j.pelvis.x, j.pelvis.y, 0);
    setSegment('leftUpperArm', j.leftShoulder, j.leftElbow);
    setSegment('leftForearm', j.leftElbow, j.leftHand);
    setSegment('rightUpperArm', j.rightShoulder, j.rightElbow);
    setSegment('rightForearm', j.rightElbow, j.rightHand);
    setSegment('leftUpperLeg', j.leftHip, j.leftKnee);
    setSegment('leftLowerLeg', j.leftKnee, j.leftFoot);
    setSegment('rightUpperLeg', j.rightHip, j.rightKnee);
    setSegment('rightLowerLeg', j.rightKnee, j.rightFoot);
    return targets;
  }

  private normalizeRadians(value: number) {
    while (value > Math.PI) value -= Math.PI * 2;
    while (value < -Math.PI) value += Math.PI * 2;
    return value;
  }

  private layoutStandingPose() {
    const j = this.getStandingJoints();
    this.setCircleTransform('head', j.head.x, j.head.y, 0);
    this.setBoxTransform('chest', j.chest.x, j.chest.y, 0);
    this.setBoxTransform('pelvis', j.pelvis.x, j.pelvis.y, 0);
    this.setSegmentTransform('leftUpperArm', j.leftShoulder, j.leftElbow);
    this.setSegmentTransform('leftForearm', j.leftElbow, j.leftHand);
    this.setSegmentTransform('rightUpperArm', j.rightShoulder, j.rightElbow);
    this.setSegmentTransform('rightForearm', j.rightElbow, j.rightHand);
    this.setSegmentTransform('leftUpperLeg', j.leftHip, j.leftKnee);
    this.setSegmentTransform('leftLowerLeg', j.leftKnee, j.leftFoot);
    this.setSegmentTransform('rightUpperLeg', j.rightHip, j.rightKnee);
    this.setSegmentTransform('rightLowerLeg', j.rightKnee, j.rightFoot);
  }

  private layoutCatchDivePose(sign: 1 | -1, flightDirection: Phaser.Math.Vector2): Record<string, { x: number; y: number }> {
    const chestPx = this.toPixels(this.getBody('chest').getPosition());
    const cx = chestPx.x;
    const cy = chestPx.y;

    // Source of truth mới: tính anatomical joint points trước, body chỉ được đặt theo các point đó.
    // Không rotate chest rồi suy ra vai nữa, vì cách đó dễ sai hệ trục và làm vai tụt khỏi thân.
    const armDirection = this.getRaisedArmDirection(sign, flightDirection);
    const ux = armDirection.x;
    const uy = armDirection.y;
    const px = -uy;
    const py = ux;
    const chestAngle = Phaser.Math.RadToDeg(Math.atan2(uy, ux)) - 90;

    const neck = { x: cx + ux * this.s(22), y: cy + uy * this.s(22) };
    const spine = { x: cx - ux * this.s(24), y: cy - uy * this.s(24) };
    const shoulderHalf = this.s(19);
    const leftShoulder = {
      x: neck.x - px * shoulderHalf,
      y: neck.y - py * shoulderHalf,
    };
    const rightShoulder = {
      x: neck.x + px * shoulderHalf,
      y: neck.y + py * shoulderHalf,
    };

    const pelvis = { x: spine.x - ux * this.s(20), y: spine.y - uy * this.s(20) + this.s(5) };
    const head = { x: neck.x + ux * this.s(19), y: neck.y + uy * this.s(19) - this.s(2) };

    this.setBoxTransform('chest', cx, cy, chestAngle);
    this.setBoxTransform('pelvis', pelvis.x, pelvis.y, chestAngle + sign * 4);
    this.setCircleTransform('head', head.x, head.y, chestAngle - sign * 3);

    // Cả cánh tay duỗi thẳng: shoulder -> elbow -> hand cùng vector armDirection.
    const leftArm = this.makeStraightArmAlongDirection(leftShoulder, 'leftUpperArm', 'leftForearm', armDirection, -this.s(3));
    const rightArm = this.makeStraightArmAlongDirection(rightShoulder, 'rightUpperArm', 'rightForearm', armDirection, this.s(3));
    this.setSegmentTransform('leftUpperArm', leftShoulder, leftArm.elbow);
    this.setSegmentTransform('leftForearm', leftArm.elbow, leftArm.hand);
    this.setSegmentTransform('rightUpperArm', rightShoulder, rightArm.elbow);
    this.setSegmentTransform('rightForearm', rightArm.elbow, rightArm.hand);

    // 1 chân co gối lên, chân còn lại trailing sau thân.
    const raisedUpper: PartKey = sign > 0 ? 'rightUpperLeg' : 'leftUpperLeg';
    const raisedLower: PartKey = sign > 0 ? 'rightLowerLeg' : 'leftLowerLeg';
    const trailUpper: PartKey = sign > 0 ? 'leftUpperLeg' : 'rightUpperLeg';
    const trailLower: PartKey = sign > 0 ? 'leftLowerLeg' : 'rightLowerLeg';

    const raisedHip = { x: pelvis.x + px * this.s(10), y: pelvis.y + py * this.s(10) };
    const trailHip = { x: pelvis.x - px * this.s(10) - ux * this.s(8), y: pelvis.y - py * this.s(10) - uy * this.s(8) };
    const raisedKnee = this.projectFrom(raisedHip, sign, 34, this.getInfo(raisedUpper).h);
    const raisedFoot = this.projectFrom(raisedKnee, sign, 86, this.getInfo(raisedLower).h);
    const trailKnee = this.projectFrom(trailHip, sign, 166, this.getInfo(trailUpper).h);
    const trailFoot = this.projectFrom(trailKnee, sign, 158, this.getInfo(trailLower).h);

    this.setSegmentTransform(raisedUpper, raisedHip, raisedKnee);
    this.setSegmentTransform(raisedLower, raisedKnee, raisedFoot);
    this.setSegmentTransform(trailUpper, trailHip, trailKnee);
    this.setSegmentTransform(trailLower, trailKnee, trailFoot);

    return {
      neck,
      spine,
      leftShoulder,
      leftElbow: leftArm.elbow,
      rightShoulder,
      rightElbow: rightArm.elbow,
      leftHip: trailUpper === 'leftUpperLeg' ? trailHip : raisedHip,
      leftKnee: trailUpper === 'leftUpperLeg' ? trailKnee : raisedKnee,
      rightHip: trailUpper === 'rightUpperLeg' ? trailHip : raisedHip,
      rightKnee: trailUpper === 'rightUpperLeg' ? trailKnee : raisedKnee,
    };
  }

  private getRaisedArmDirection(sign: 1 | -1, flightDirection: Phaser.Math.Vector2) {
    // Pixel coordinates: y âm là hướng lên. Ép tay hướng lên-trước để cả vai + khuỷu + bàn tay đều dơ lên.
    const x = sign * Math.max(Math.abs(flightDirection.x), 0.82);
    const y = Math.min(flightDirection.y, -0.58);
    const length = Math.max(Math.hypot(x, y), 0.001);
    return new Phaser.Math.Vector2(x / length, y / length);
  }

  private bodyLocalPointPixels(key: PartKey, localXpx: number, localYpx: number) {
    const body = this.getBody(key);
    // Screen local: +Y đi xuống. Planck local: +Y đi lên.
    const worldPoint = body.getWorldPoint(Vec2(localXpx / PPM, -localYpx / PPM));
    return this.toPixels(worldPoint);
  }

  private rotatedPoint(cx: number, cy: number, localX: number, localY: number, angleDeg: number) {
    const rad = Phaser.Math.DegToRad(angleDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: cx + localX * cos - localY * sin,
      y: cy + localX * sin + localY * cos,
    };
  }

  private makeStraightArmAlongDirection(
    shoulder: { x: number; y: number },
    upperKey: PartKey,
    foreKey: PartKey,
    direction: Phaser.Math.Vector2,
    perpendicularOffset: number,
  ) {
    const upperLen = this.getInfo(upperKey).h;
    const foreLen = this.getInfo(foreKey).h;
    const ux = direction.x;
    const uy = direction.y;
    const px = -uy;
    const py = ux;

    const elbow = {
      x: shoulder.x + ux * upperLen + px * perpendicularOffset,
      y: shoulder.y + uy * upperLen + py * perpendicularOffset,
    };
    const hand = {
      x: elbow.x + ux * foreLen,
      y: elbow.y + uy * foreLen,
    };
    return { elbow, hand };
  }

  private projectFrom(from: { x: number; y: number }, sign: 1 | -1, angleDeg: number, length: number) {
    const rad = Phaser.Math.DegToRad(angleDeg);
    return {
      x: from.x + Math.cos(rad) * length * sign,
      y: from.y + Math.sin(rad) * length,
    };
  }

  private lockStandingPose() {
    this.bodies.forEach(({ body }) => {
      body.setLinearVelocity(Vec2(0, 0));
      body.setAngularVelocity(0);
      body.setType('static');
    });
  }

  private setAllDynamic() {
    this.bodies.forEach(({ body }) => body.setType('dynamic'));
  }

  private setBoxTransform(key: PartKey, xPx: number, yPx: number, angleDeg: number) {
    const p = this.toWorld(xPx, yPx);
    const body = this.getBody(key);
    body.setTransform(Vec2(p.x, p.y), -Phaser.Math.DegToRad(angleDeg));
    body.setLinearVelocity(Vec2(0, 0));
    body.setAngularVelocity(0);
  }

  private setCircleTransform(key: PartKey, xPx: number, yPx: number, angleDeg: number) {
    this.setBoxTransform(key, xPx, yPx, angleDeg);
  }

  private setSegmentTransform(key: PartKey, a: { x: number; y: number }, b: { x: number; y: number }) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    this.setBoxTransform(key, (a.x + b.x) / 2, (a.y + b.y) / 2, Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90);
  }

  private draw() {
    this.graphics.clear();

    this.bodies.forEach((info, key) => {
      const p = this.toPixels(info.body.getPosition());
      const angleDeg = -Phaser.Math.RadToDeg(info.body.getAngle());

      if (info.isCircle) {
        this.graphics.fillStyle(info.color, 1).lineStyle(this.s(4), OUTLINE_COLOR, 1);
        this.graphics.fillCircle(p.x, p.y, info.w / 2);
        this.graphics.strokeCircle(p.x, p.y, info.w / 2);
        this.graphics.fillStyle(0x2b170e, 1).fillRect(p.x - this.s(11), p.y - this.s(15), this.s(22), this.s(8));
      } else if (key === 'chest' || key === 'pelvis') {
        this.drawRotatedBox(p.x, p.y, info.w, info.h, angleDeg, info.color);
      } else {
        const ends = this.segmentEnds(p.x, p.y, info.h, angleDeg);
        this.graphics.lineStyle(info.w + 4, OUTLINE_COLOR, 1).lineBetween(ends.a.x, ends.a.y, ends.b.x, ends.b.y);
        this.graphics.lineStyle(info.w, info.color, 1).lineBetween(ends.a.x, ends.a.y, ends.b.x, ends.b.y);
        this.graphics.fillStyle(info.color, 1).fillCircle(ends.a.x, ends.a.y, info.w / 2).fillCircle(ends.b.x, ends.b.y, info.w / 2);
      }
    });

    if (DEBUG_RAGDOLL) this.drawDebug();
  }

  private drawDebug() {
    for (const { joint } of this.joints) {
      const a = this.toPixels(joint.getAnchorA());
      const b = this.toPixels(joint.getAnchorB());
      this.graphics.lineStyle(1, 0x00e5ff, 0.95).lineBetween(a.x, a.y, b.x, b.y);
      this.graphics.fillStyle(0xffff00, 1).fillCircle(a.x, a.y, 2.4);
      this.graphics.fillStyle(0xff3355, 1).fillCircle(b.x, b.y, 2.4);
    }

    this.bodies.forEach(({ body }) => {
      const p = this.toPixels(body.getPosition());
      this.graphics.fillStyle(0xffffff, 0.9).fillCircle(p.x, p.y, 2.2);
    });

    const chest = this.getBody('chest');
    const p = this.toPixels(chest.getPosition());
    const v = chest.getLinearVelocity();
    this.graphics.lineStyle(2, 0x00ff66, 0.9).lineBetween(p.x, p.y, p.x + v.x * 18, p.y - v.y * 18);
  }

  private drawRotatedBox(x: number, y: number, w: number, h: number, angleDeg: number, color: number) {
    const hw = w / 2;
    const hh = h / 2;
    const rad = Phaser.Math.DegToRad(angleDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const points = [
      { x: -hw, y: -hh },
      { x: hw, y: -hh },
      { x: hw, y: hh },
      { x: -hw, y: hh },
    ].map((p) => ({ x: x + p.x * cos - p.y * sin, y: y + p.x * sin + p.y * cos }));

    this.graphics.fillStyle(color, 1).lineStyle(this.s(4), OUTLINE_COLOR, 1);
    this.graphics.fillPoints(points, true);
    this.graphics.strokePoints(points, true);
  }

  private segmentEnds(x: number, y: number, length: number, angleDeg: number) {
    const rad = Phaser.Math.DegToRad(angleDeg + 90);
    const dx = Math.cos(rad) * length / 2;
    const dy = Math.sin(rad) * length / 2;
    return { a: { x: x - dx, y: y - dy }, b: { x: x + dx, y: y + dy } };
  }

  private getStandingJoints() {
    return {
      head: { x: this.x, y: this.y - this.s(68) },
      neck: { x: this.x, y: this.y - this.s(52) },
      chest: { x: this.x, y: this.y - this.s(27) },
      spine: { x: this.x, y: this.y - this.s(2) },
      pelvis: { x: this.x, y: this.y + this.s(18) },
      leftShoulder: { x: this.x - this.s(24), y: this.y - this.s(47) },
      leftElbow: { x: this.x - this.s(52), y: this.y - this.s(19) },
      leftHand: { x: this.x - this.s(78), y: this.y + this.s(8) },
      rightShoulder: { x: this.x + this.s(24), y: this.y - this.s(47) },
      rightElbow: { x: this.x + this.s(52), y: this.y - this.s(19) },
      rightHand: { x: this.x + this.s(78), y: this.y + this.s(8) },
      leftHip: { x: this.x - this.s(14), y: this.y + this.s(32) },
      leftKnee: { x: this.x - this.s(20), y: this.y + this.s(73) },
      leftFoot: { x: this.x - this.s(24), y: this.y + this.s(116) },
      rightHip: { x: this.x + this.s(14), y: this.y + this.s(32) },
      rightKnee: { x: this.x + this.s(20), y: this.y + this.s(73) },
      rightFoot: { x: this.x + this.s(24), y: this.y + this.s(116) },
    };
  }

  private getSimpleDiveLead(key: PartKey) {
    // Vẫn chỉ là initial velocity trong Box2D, không có phase animation.
    // Tay/đầu nhanh hơn nhẹ để hướng bắt bóng, chân/hông chậm hơn nhẹ để trailing.
    if (key === 'head') return { x: 1.14, y: 0.28, spin: 0.75 };
    // Upper arm và forearm dùng cùng lead để cả cánh tay không bị kéo gập ngay lúc release.
    if (key.includes('Forearm')) return { x: 1.22, y: 0.62, spin: 0.35 };
    if (key.includes('UpperArm')) return { x: 1.22, y: 0.62, spin: 0.35 };
    if (key === 'pelvis') return { x: 0.9, y: -0.1, spin: 1.0 };
    if (key.includes('Leg')) return { x: 0.82, y: -0.18, spin: 0.9 };
    return { x: 1, y: 0, spin: 1 };
  }

  private toWorld(xPx: number, yPx: number) {
    return { x: xPx / PPM, y: (GAME_HEIGHT - yPx) / PPM };
  }

  private toPixels(v: { x: number; y: number }) {
    return { x: v.x * PPM, y: GAME_HEIGHT - v.y * PPM };
  }

  private s(value: number) {
    return value * this.scale;
  }

  private getBody(key: PartKey) {
    return this.getInfo(key).body;
  }

  private getInfo(key: PartKey) {
    const info = this.bodies.get(key);
    if (!info) throw new Error(`Missing planck body: ${key}`);
    return info;
  }
}
