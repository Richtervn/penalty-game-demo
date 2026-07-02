import Phaser from 'phaser';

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

type MatterBody = MatterJS.BodyType;

type SegmentSpec = {
  key: PartKey;
  texture: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  thickness: number;
};

type PosePart = {
  key: PartKey;
  x: number;
  y: number;
  angle: number;
};

const BODY_COLOR = 0xffd34d;
const SHIRT_COLOR = 0x1f5cff;
const SHORTS_COLOR = 0x162e75;
const GLOVE_COLOR = 0xffffff;
const SOCK_COLOR = 0xeeeeee;
const OUTLINE_COLOR = 0x111111;
const DEBUG_RAGDOLL = true;

export class RagdollKeeper {
  private readonly scale = 0.45;
  private parts = new Map<PartKey, Phaser.Physics.Matter.Image>();
  private segmentLengths = new Map<PartKey, number>();
  private constraints: MatterJS.ConstraintType[] = [];
  private goalTethers: MatterJS.ConstraintType[] = [];
  private graphics: Phaser.GameObjects.Graphics;
  private standUpEvent?: Phaser.Time.TimerEvent;
  private gravityEnableEvent?: Phaser.Time.TimerEvent;
  private isDiving = false;

  constructor(private scene: Phaser.Scene, private x: number, private y: number) {
    this.graphics = scene.add.graphics().setDepth(30);
    this.createBody();
    this.lockStandingPose();
    this.drawHumanSkin();
  }

  update() {
    if (this.isDiving) {
      this.applyJointAngleLimits();
    }
    this.drawHumanSkin();
  }

  diveTo(target: Phaser.Math.Vector2) {
    const chest = this.getPart('chest');
    const direction = target.clone().subtract(new Phaser.Math.Vector2(chest.x, chest.y));

    if (!this.isDiving) {
      this.isDiving = true;
      // Chuyển từ pose đứng sang pose goalkeeper dive: cả người nghiêng chéo, tay vươn trước.
      this.layoutDivePose(direction.x >= 0 ? 1 : -1);
      // Release pose lock. From this moment the keeper is a constrained ragdoll.
      this.parts.forEach((part) => {
        part.setStatic(false);
        // Phase đầu bay chéo như goalkeeper, sau đó mới bật gravity để rơi xuống.
        part.setIgnoreGravity(true);
      });
      // DEBUG: bỏ dây neo về khung thành, nếu không nó kéo thủ môn bật ngược lại.
      this.releaseGoalTethers();
    }

    const updatedChest = this.getPart('chest');
    direction.copy(target).subtract(new Phaser.Math.Vector2(updatedChest.x, updatedChest.y));
    const distance = Math.max(direction.length(), 1);
    direction.normalize();

    // Bay chéo tự nhiên: vận tốc ngang là chính, có lift nhẹ rồi sau đó gravity kéo rơi xuống.
    const impulse = Phaser.Math.Clamp(distance / 30, 8, 15);
    const horizontalSign = direction.x === 0 ? 1 : Math.sign(direction.x);
    const horizontalVelocity = horizontalSign * impulse;
    const verticalVelocity = Phaser.Math.Clamp(direction.y * impulse * 0.42 - 2.2, -4.2, 1.2);

    this.parts.forEach((part, key) => {
      const multiplier = this.getDiveVelocityMultiplier(key);
      const leadLift = this.getDiveLeadLift(key);
      part.setIgnoreGravity(true);
      // Head + hands phải lead hướng bay; hông/chân chậm hơn để cảm giác người lao đầu/tay trước.
      part.setVelocity(horizontalVelocity * multiplier, verticalVelocity + leadLift);
      part.setAngularVelocity(direction.x > 0 ? 0.018 : -0.018);
    });

    this.gravityEnableEvent?.remove(false);
    this.gravityEnableEvent = this.scene.time.delayedCall(680, () => {
      this.parts.forEach((part) => part.setIgnoreGravity(false));
    });

    this.standUpEvent?.remove(false);
    this.standUpEvent = this.scene.time.delayedCall(2200, () => this.standUp());
  }

  reset() {
    this.standUp();
  }

  private standUp() {
    this.isDiving = false;
    this.standUpEvent?.remove(false);
    this.standUpEvent = undefined;
    this.gravityEnableEvent?.remove(false);
    this.gravityEnableEvent = undefined;

    this.parts.forEach((part) => {
      part.setVelocity(0, 0);
      part.setAngularVelocity(0);
      part.setIgnoreGravity(true);
      part.setStatic(false);
    });

    this.layoutStandingPose();
    this.lockStandingPose();

    if (this.goalTethers.length === 0) {
      this.addGoalTethers();
    }
  }

  private createBody() {
    const bodyOptions: MatterJS.IChamferableBodyDefinition = {
      frictionAir: 0.14,
      friction: 0.7,
      restitution: 0.03,
      density: 0.0014,
      label: 'keeper',
      // Các mảnh của cùng ragdoll không nên tự va vào nhau, nếu không khớp sẽ bị bật ngược/mất form.
      collisionFilter: { group: -1 },
    };

    const addCapsule = (spec: SegmentSpec) => {
      const dx = spec.bx - spec.ax;
      const dy = spec.by - spec.ay;
      const length = Math.hypot(dx, dy);
      const cx = (spec.ax + spec.bx) / 2;
      const cy = (spec.ay + spec.by) / 2;
      const angle = Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90;

      const part = this.scene.matter.add.image(cx, cy, spec.texture, undefined, bodyOptions)
        .setDisplaySize(spec.thickness, length)
        .setDepth(25)
        .setAlpha(0.01); // physics body hidden; human shape is drawn by Graphics below

      part.setRectangle(spec.thickness, length, { chamfer: { radius: spec.thickness * 0.5 } });
      part.setAngle(angle);
      part.setIgnoreGravity(true);
      this.parts.set(spec.key, part);
      this.segmentLengths.set(spec.key, length);
      return part;
    };

    const addBox = (key: PartKey, texture: string, x: number, y: number, w: number, h: number, angle = 0) => {
      const part = this.scene.matter.add.image(x, y, texture, undefined, bodyOptions)
        .setDisplaySize(w, h)
        .setDepth(25)
        .setAlpha(0.01);

      if (key === 'head') {
        part.setCircle(w / 2);
      } else {
        part.setRectangle(w, h, { chamfer: { radius: Math.min(w, h) * 0.35 } });
      }

      part.setAngle(angle);
      part.setIgnoreGravity(true);
      this.parts.set(key, part);
      return part;
    };

    const j = this.getStandingJoints();

    const head = addBox('head', 'keeperHead', j.head.x, j.head.y, this.s(32), this.s(32));
    const chest = addBox('chest', 'keeperTorso', j.chest.x, j.chest.y, this.s(46), this.s(58));
    const pelvis = addBox('pelvis', 'keeperShorts', j.pelvis.x, j.pelvis.y, this.s(48), this.s(30));

    const leftUpperArm = addCapsule({ key: 'leftUpperArm', texture: 'keeperLimb', ...j.leftShoulder, bx: j.leftElbow.x, by: j.leftElbow.y, thickness: this.s(17) });
    const leftForearm = addCapsule({ key: 'leftForearm', texture: 'keeperGlove', ax: j.leftElbow.x, ay: j.leftElbow.y, bx: j.leftHand.x, by: j.leftHand.y, thickness: this.s(18) });
    const rightUpperArm = addCapsule({ key: 'rightUpperArm', texture: 'keeperLimb', ...j.rightShoulder, bx: j.rightElbow.x, by: j.rightElbow.y, thickness: this.s(17) });
    const rightForearm = addCapsule({ key: 'rightForearm', texture: 'keeperGlove', ax: j.rightElbow.x, ay: j.rightElbow.y, bx: j.rightHand.x, by: j.rightHand.y, thickness: this.s(18) });

    const leftUpperLeg = addCapsule({ key: 'leftUpperLeg', texture: 'keeperLimb', ...j.leftHip, bx: j.leftKnee.x, by: j.leftKnee.y, thickness: this.s(20) });
    const leftLowerLeg = addCapsule({ key: 'leftLowerLeg', texture: 'keeperSock', ax: j.leftKnee.x, ay: j.leftKnee.y, bx: j.leftFoot.x, by: j.leftFoot.y, thickness: this.s(18) });
    const rightUpperLeg = addCapsule({ key: 'rightUpperLeg', texture: 'keeperLimb', ...j.rightHip, bx: j.rightKnee.x, by: j.rightKnee.y, thickness: this.s(20) });
    const rightLowerLeg = addCapsule({ key: 'rightLowerLeg', texture: 'keeperSock', ax: j.rightKnee.x, ay: j.rightKnee.y, bx: j.rightFoot.x, by: j.rightFoot.y, thickness: this.s(18) });

    // Constraints are now zero-length pin joints at the exact anatomical joint positions.
    // That keeps limb lengths stable; Matter preserves each rigid segment length, while these pins keep endpoints joined.
    this.pin(head, chest, 0, this.s(16), 0, this.s(-30));
    this.pin(chest, pelvis, 0, this.s(29), 0, this.s(-15));

    this.pin(chest, leftUpperArm, this.s(-24), this.s(-20), 0, -this.len('leftUpperArm') / 2);
    this.pin(leftUpperArm, leftForearm, 0, this.len('leftUpperArm') / 2, 0, -this.len('leftForearm') / 2);
    this.pin(chest, rightUpperArm, this.s(24), this.s(-20), 0, -this.len('rightUpperArm') / 2);
    this.pin(rightUpperArm, rightForearm, 0, this.len('rightUpperArm') / 2, 0, -this.len('rightForearm') / 2);

    this.pin(pelvis, leftUpperLeg, this.s(-14), this.s(14), 0, -this.len('leftUpperLeg') / 2);
    this.pin(leftUpperLeg, leftLowerLeg, 0, this.len('leftUpperLeg') / 2, 0, -this.len('leftLowerLeg') / 2);
    this.pin(pelvis, rightUpperLeg, this.s(14), this.s(14), 0, -this.len('rightUpperLeg') / 2);
    this.pin(rightUpperLeg, rightLowerLeg, 0, this.len('rightUpperLeg') / 2, 0, -this.len('rightLowerLeg') / 2);

    this.addGoalTethers();
  }

  private pin(
    a: Phaser.Physics.Matter.Image,
    b: Phaser.Physics.Matter.Image,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ) {
    const constraint = this.scene.matter.add.constraint(
      a.body as MatterBody,
      b.body as MatterBody,
      0,
      1,
      {
        pointA: { x: ax, y: ay },
        pointB: { x: bx, y: by },
        damping: 0.05,
      },
    );
    this.constraints.push(constraint);
  }

  private releaseGoalTethers() {
    for (const tether of this.goalTethers) {
      this.scene.matter.world.remove(tether);
    }
    this.goalTethers = [];
  }

  private addGoalTethers() {
    const chest = this.getPart('chest');
    const pelvis = this.getPart('pelvis');

    this.goalTethers.push(
      this.scene.matter.add.worldConstraint(chest.body as MatterBody, 0, 0.01, {
        pointA: { x: this.x, y: this.y - this.s(22) },
        pointB: { x: 0, y: 0 },
        damping: 0.08,
      }),
      this.scene.matter.add.worldConstraint(pelvis.body as MatterBody, 0, 0.007, {
        pointA: { x: this.x, y: this.y + this.s(20) },
        pointB: { x: 0, y: 0 },
        damping: 0.08,
      }),
    );
  }

  private getDiveVelocityMultiplier(key: PartKey) {
    if (key === 'head') return 1.24;
    if (key.includes('Forearm')) return 1.34;
    if (key.includes('UpperArm')) return 1.24;
    if (key === 'chest') return 1.08;
    if (key === 'pelvis') return 0.82;
    if (key.includes('UpperLeg')) return 0.72;
    if (key.includes('LowerLeg')) return 0.62;
    return 1;
  }

  private getDiveLeadLift(key: PartKey) {
    if (key === 'head') return -0.55;
    if (key.includes('Forearm')) return -0.8;
    if (key.includes('UpperArm')) return -0.55;
    if (key.includes('Leg')) return 0.35;
    if (key === 'pelvis') return 0.2;
    return 0;
  }

  private applyJointAngleLimits() {
    // Matter.js không có max-angle joint built-in như Box2D.
    // Workaround: clamp relative angle giữa các limb để khuỷu/gối không bẻ ngược quá mức khi ngã.
    this.limitRelativeAngle('leftForearm', 'leftUpperArm', 120);
    this.limitRelativeAngle('rightForearm', 'rightUpperArm', 120);
    this.limitRelativeAngle('leftLowerLeg', 'leftUpperLeg', 105);
    this.limitRelativeAngle('rightLowerLeg', 'rightUpperLeg', 105);
    this.limitRelativeAngle('leftUpperArm', 'chest', 135);
    this.limitRelativeAngle('rightUpperArm', 'chest', 135);
    this.limitRelativeAngle('leftUpperLeg', 'pelvis', 80);
    this.limitRelativeAngle('rightUpperLeg', 'pelvis', 80);
    this.limitRelativeAngle('head', 'chest', 38);
    this.limitRelativeAngle('pelvis', 'chest', 45);
  }

  private limitRelativeAngle(childKey: PartKey, parentKey: PartKey, maxAbsDegrees: number) {
    const child = this.getPart(childKey);
    const parent = this.getPart(parentKey);
    const delta = this.normalizeDegrees(child.angle - parent.angle);
    const clamped = Phaser.Math.Clamp(delta, -maxAbsDegrees, maxAbsDegrees);

    if (Math.abs(delta - clamped) > 0.5) {
      child.setAngle(parent.angle + clamped);
      child.setAngularVelocity(0);
    }
  }

  private normalizeDegrees(value: number) {
    return Phaser.Math.Wrap(value + 180, 0, 360) - 180;
  }

  private drawHumanSkin() {
    this.graphics.clear();

    const drawLimb = (key: PartKey, color: number, width: number) => {
      const len = this.len(key);
      const top = this.localToWorld(key, 0, -len / 2);
      const bottom = this.localToWorld(key, 0, len / 2);
      this.graphics.lineStyle(width + 4, OUTLINE_COLOR, 1).lineBetween(top.x, top.y, bottom.x, bottom.y);
      this.graphics.lineStyle(width, color, 1).lineBetween(top.x, top.y, bottom.x, bottom.y);
      this.graphics.fillStyle(color, 1).fillCircle(top.x, top.y, width / 2).fillCircle(bottom.x, bottom.y, width / 2);
    };

    drawLimb('leftUpperArm', BODY_COLOR, this.s(16));
    drawLimb('rightUpperArm', BODY_COLOR, this.s(16));
    drawLimb('leftForearm', GLOVE_COLOR, this.s(17));
    drawLimb('rightForearm', GLOVE_COLOR, this.s(17));
    drawLimb('leftUpperLeg', BODY_COLOR, this.s(19));
    drawLimb('rightUpperLeg', BODY_COLOR, this.s(19));
    drawLimb('leftLowerLeg', SOCK_COLOR, this.s(17));
    drawLimb('rightLowerLeg', SOCK_COLOR, this.s(17));

    const chest = this.getPart('chest');
    const pelvis = this.getPart('pelvis');
    const head = this.getPart('head');

    this.drawRotatedBox(chest.x, chest.y, this.s(46), this.s(58), chest.angle, SHIRT_COLOR);
    this.drawRotatedBox(pelvis.x, pelvis.y, this.s(48), this.s(30), pelvis.angle, SHORTS_COLOR);

    this.graphics.fillStyle(0xffc49a, 1).lineStyle(this.s(4), OUTLINE_COLOR, 1);
    this.graphics.fillCircle(head.x, head.y, this.s(16));
    this.graphics.strokeCircle(head.x, head.y, this.s(16));
    this.graphics.fillStyle(0x2b170e, 1).fillRect(head.x - this.s(11), head.y - this.s(15), this.s(22), this.s(8));

    if (DEBUG_RAGDOLL) {
      this.drawRagdollDebug();
    }
  }

  private drawRagdollDebug() {
    // Cyan: constraint line thực tế giữa 2 anchor.
    // Yellow/red: 2 anchor của constraint.
    // White: center từng rigid body.
    // Green: velocity của chest để xem hướng bay.
    for (const constraint of this.constraints) {
      const c = constraint as MatterJS.ConstraintType & {
        bodyA?: MatterBody;
        bodyB?: MatterBody;
        pointA?: { x: number; y: number };
        pointB?: { x: number; y: number };
      };
      if (!c.bodyA || !c.bodyB) continue;

      const a = this.bodyPointToWorld(c.bodyA, c.pointA ?? { x: 0, y: 0 });
      const b = this.bodyPointToWorld(c.bodyB, c.pointB ?? { x: 0, y: 0 });
      this.graphics.lineStyle(1, 0x00e5ff, 0.95).lineBetween(a.x, a.y, b.x, b.y);
      this.graphics.fillStyle(0xffff00, 1).fillCircle(a.x, a.y, 2.4);
      this.graphics.fillStyle(0xff3355, 1).fillCircle(b.x, b.y, 2.4);
    }

    this.parts.forEach((part, key) => {
      this.graphics.fillStyle(0xffffff, 0.9).fillCircle(part.x, part.y, 2.2);

      if (key !== 'head' && key !== 'chest' && key !== 'pelvis') {
        const len = this.len(key);
        const top = this.localToWorld(key, 0, -len / 2);
        const bottom = this.localToWorld(key, 0, len / 2);
        this.graphics.lineStyle(1, 0xffaa00, 0.55).lineBetween(top.x, top.y, bottom.x, bottom.y);
        this.graphics.fillStyle(0x00ff66, 0.85).fillCircle(top.x, top.y, 2);
        this.graphics.fillStyle(0xff8800, 0.85).fillCircle(bottom.x, bottom.y, 2);
      }
    });

    const chest = this.getPart('chest');
    const velocity = chest.body?.velocity ?? { x: 0, y: 0 };
    this.graphics.lineStyle(2, 0x00ff66, 0.9).lineBetween(chest.x, chest.y, chest.x + velocity.x * 4, chest.y + velocity.y * 4);
  }

  private bodyPointToWorld(body: MatterBody, point: { x: number; y: number }) {
    const angle = body.angle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: body.position.x + point.x * cos - point.y * sin,
      y: body.position.y + point.x * sin + point.y * cos,
    };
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
    ].map((p) => new Phaser.Geom.Point(x + p.x * cos - p.y * sin, y + p.x * sin + p.y * cos));

    this.graphics.fillStyle(color, 1).lineStyle(this.s(4), OUTLINE_COLOR, 1);
    this.graphics.fillPoints(points, true);
    this.graphics.strokePoints(points, true);
  }

  private layoutDivePose(sign: 1 | -1) {
    const chest = this.getPart('chest');
    const cx = chest.x;
    const cy = chest.y;
    const bodyAngle = sign > 0 ? -82 : 82;

    this.getPart('chest').setPosition(cx, cy).setAngle(bodyAngle);
    this.getPart('pelvis').setPosition(cx - sign * this.s(34), cy + this.s(9)).setAngle(bodyAngle);
    this.getPart('head').setPosition(cx + sign * this.s(34), cy - this.s(8)).setAngle(bodyAngle);

    // Hai tay đưa hẳn ra trước đầu, giống thủ môn đổ người bắt bóng.
    const shoulderA = { x: cx + sign * this.s(10), y: cy - this.s(18) };
    const shoulderB = { x: cx + sign * this.s(14), y: cy + this.s(1) };
    const hipA = { x: cx - sign * this.s(32), y: cy + this.s(16) };
    const hipB = { x: cx - sign * this.s(42), y: cy + this.s(4) };

    const elbowA = this.projectDivePoint(shoulderA, sign, -10, this.len('leftUpperArm'));
    const handA = this.projectDivePoint(elbowA, sign, -8, this.len('leftForearm'));
    const elbowB = this.projectDivePoint(shoulderB, sign, -2, this.len('rightUpperArm'));
    const handB = this.projectDivePoint(elbowB, sign, -6, this.len('rightForearm'));

    const kneeA = this.projectDivePoint(hipA, sign, 158, this.len('leftUpperLeg'));
    const footA = this.projectDivePoint(kneeA, sign, 172, this.len('leftLowerLeg'));
    const kneeB = this.projectDivePoint(hipB, sign, 138, this.len('rightUpperLeg'));
    const footB = this.projectDivePoint(kneeB, sign, 160, this.len('rightLowerLeg'));

    this.setSegmentBetween('leftUpperArm', shoulderA, elbowA);
    this.setSegmentBetween('leftForearm', elbowA, handA);
    this.setSegmentBetween('rightUpperArm', shoulderB, elbowB);
    this.setSegmentBetween('rightForearm', elbowB, handB);
    this.setSegmentBetween('leftUpperLeg', hipA, kneeA);
    this.setSegmentBetween('leftLowerLeg', kneeA, footA);
    this.setSegmentBetween('rightUpperLeg', hipB, kneeB);
    this.setSegmentBetween('rightLowerLeg', kneeB, footB);
  }

  private projectDivePoint(from: { x: number; y: number }, sign: 1 | -1, rightFacingAngleDeg: number, length: number) {
    const rad = Phaser.Math.DegToRad(rightFacingAngleDeg);
    return {
      x: from.x + Math.cos(rad) * length * sign,
      y: from.y + Math.sin(rad) * length,
    };
  }

  private setSegmentBetween(key: PartKey, a: { x: number; y: number }, b: { x: number; y: number }) {
    const part = this.getPart(key);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    part.setPosition((a.x + b.x) / 2, (a.y + b.y) / 2);
    part.setAngle(Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90);
  }

  private layoutStandingPose() {
    for (const item of this.getStandingPose()) {
      const part = this.getPart(item.key);
      part.setPosition(item.x, item.y);
      part.setAngle(item.angle);
    }
  }

  private lockStandingPose() {
    this.parts.forEach((part) => part.setStatic(true));
  }

  private getStandingJoints() {
    return {
      head: { x: this.x, y: this.y - this.s(68) },
      chest: { x: this.x, y: this.y - this.s(27) },
      pelvis: { x: this.x, y: this.y + this.s(18) },
      leftShoulder: { ax: this.x - this.s(24), ay: this.y - this.s(47) },
      leftElbow: { x: this.x - this.s(52), y: this.y - this.s(19) },
      leftHand: { x: this.x - this.s(78), y: this.y + this.s(8) },
      rightShoulder: { ax: this.x + this.s(24), ay: this.y - this.s(47) },
      rightElbow: { x: this.x + this.s(52), y: this.y - this.s(19) },
      rightHand: { x: this.x + this.s(78), y: this.y + this.s(8) },
      leftHip: { ax: this.x - this.s(14), ay: this.y + this.s(32) },
      leftKnee: { x: this.x - this.s(20), y: this.y + this.s(73) },
      leftFoot: { x: this.x - this.s(24), y: this.y + this.s(116) },
      rightHip: { ax: this.x + this.s(14), ay: this.y + this.s(32) },
      rightKnee: { x: this.x + this.s(20), y: this.y + this.s(73) },
      rightFoot: { x: this.x + this.s(24), y: this.y + this.s(116) },
    };
  }

  private getStandingPose(): PosePart[] {
    const j = this.getStandingJoints();
    const segmentPose = (key: PartKey, a: { ax: number; ay: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.ax;
      const dy = b.y - a.ay;
      return {
        key,
        x: (a.ax + b.x) / 2,
        y: (a.ay + b.y) / 2,
        angle: Phaser.Math.RadToDeg(Math.atan2(dy, dx)) - 90,
      };
    };

    return [
      { key: 'head', x: j.head.x, y: j.head.y, angle: 0 },
      { key: 'chest', x: j.chest.x, y: j.chest.y, angle: 0 },
      { key: 'pelvis', x: j.pelvis.x, y: j.pelvis.y, angle: 0 },
      segmentPose('leftUpperArm', j.leftShoulder, j.leftElbow),
      segmentPose('leftForearm', { ax: j.leftElbow.x, ay: j.leftElbow.y }, j.leftHand),
      segmentPose('rightUpperArm', j.rightShoulder, j.rightElbow),
      segmentPose('rightForearm', { ax: j.rightElbow.x, ay: j.rightElbow.y }, j.rightHand),
      segmentPose('leftUpperLeg', j.leftHip, j.leftKnee),
      segmentPose('leftLowerLeg', { ax: j.leftKnee.x, ay: j.leftKnee.y }, j.leftFoot),
      segmentPose('rightUpperLeg', j.rightHip, j.rightKnee),
      segmentPose('rightLowerLeg', { ax: j.rightKnee.x, ay: j.rightKnee.y }, j.rightFoot),
    ];
  }

  private localToWorld(key: PartKey, x: number, y: number) {
    const part = this.getPart(key);
    const rotation = Phaser.Math.DegToRad(part.angle);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return {
      x: part.x + x * cos - y * sin,
      y: part.y + x * sin + y * cos,
    };
  }

  private len(key: PartKey) {
    const length = this.segmentLengths.get(key);
    if (!length) throw new Error(`Missing segment length: ${key}`);
    return length;
  }

  private s(value: number) {
    return value * this.scale;
  }

  private getPart(key: PartKey) {
    const part = this.parts.get(key);
    if (!part) throw new Error(`Missing ragdoll part: ${key}`);
    return part;
  }
}
