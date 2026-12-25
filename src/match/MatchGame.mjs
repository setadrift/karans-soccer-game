import { MATCH_CONFIG } from "./MatchConfig.mjs";
import { MatchState } from "./MatchState.mjs";
import { InputController } from "./InputController.mjs";
import { CameraController } from "./CameraController.mjs";
import { PixiRenderer } from "./render/PixiRenderer.mjs";
import { PhysicsWorld } from "./physics/PhysicsWorld.mjs";
import { BallBody } from "./physics/BallBody.mjs";
import { PlayerBody } from "./physics/PlayerBody.mjs";
import { TeamAI } from "./ai/TeamAI.mjs";
import { findBestPasserTarget, leadPassTarget } from "./ai/PassingModel.mjs";
import { PossessionRules } from "./rules/PossessionRules.mjs";
import { MatchRules } from "./rules/MatchRules.mjs";
import { FoulsAndTackles } from "./rules/FoulsAndTackles.mjs";
import { KeeperRules } from "./rules/KeeperRules.mjs";
import { AnimationStateMachine } from "./animation/AnimationStateMachine.mjs";
import { MatchAudio } from "./audio/MatchAudio.mjs";

function distanceToSegment(point, start, end) {
  const segmentX = end.x - start.x;
  const segmentY = end.y - start.y;
  const lengthSq = segmentX * segmentX + segmentY * segmentY;
  if (lengthSq <= 0.0001) return Math.hypot(point.x - end.x, point.y - end.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * segmentX + (point.y - start.y) * segmentY) / lengthSq));
  const closestX = start.x + segmentX * t;
  const closestY = start.y + segmentY * t;
  return Math.hypot(point.x - closestX, point.y - closestY);
}

export class MatchGame {
  constructor(canvas, selectedPlayer, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.state = new MatchState(selectedPlayer, options);
    this.input = new InputController(window);
    this.camera = new CameraController();
    this.physics = new PhysicsWorld();
    this.renderer = new PixiRenderer(canvas, this.state);
    this.audio = new MatchAudio(window);
    this.teamAI = new TeamAI(this.state);
    this.possessionRules = new PossessionRules(this.state);
    this.matchRules = new MatchRules(this.state, {
      onEnd: options.onEnd,
      detectGoal: () => this.physics.goalForCollider(this.ballBody?.collider),
    });
    this.tackles = new FoulsAndTackles(this.state, this.possessionRules);
    this.keepers = new KeeperRules(this.state, {
      onSave: () => {
        this.syncBallBodyToState();
        this.audio.play("save", 0.05);
      },
    });
    this.animations = new Map(this.state.players.map((unit) => [unit.id, new AnimationStateMachine(unit)]));
    this.playerBodies = new Map();
    this.ballBody = null;
    this.accumulator = 0;
    this.destroyed = false;
    this.ready = this.init();
  }

  async init() {
    await this.physics.init();
    this.ballBody = new BallBody(this.physics, this.state.ball).create();
    for (const unit of this.state.players) {
      this.playerBodies.set(unit.id, new PlayerBody(this.physics, unit).create());
    }
    await this.renderer.init();
    this.renderer.app.ticker.add((ticker) => this.tick(ticker.deltaMS / 1000));
    this.audio.startAmbience(0.018);
    this.state.addEvent("Kickoff", "neutral");
    return this;
  }

  tick(frameDt) {
    if (this.destroyed || this.state.finished) return;
    this.accumulator += Math.min(frameDt, 0.08);
    while (this.accumulator >= MATCH_CONFIG.physics.fixedDt) {
      this.update(MATCH_CONFIG.physics.fixedDt);
      this.accumulator -= MATCH_CONFIG.physics.fixedDt;
    }
    this.camera.update(this.state.controlledPlayer, this.state.ball, frameDt, this.state);
    this.renderer.update(this.camera);
  }

  update(dt) {
    const input = this.input.snapshot();
    if (input.debugToggle) {
      this.state.debugPhysics = !this.state.debugPhysics;
      this.state.addEvent(this.state.debugPhysics ? "Physics debug on" : "Physics debug off", "neutral");
    }
    const paused = this.state.pauseTimer > 0;
    if (!paused) {
      this.updateControlledPlayer(input, dt);
      this.updateAI(dt);
      this.updateAIActions(dt);
      this.processQueuedActions(dt);
      this.updatePhysics(dt);
      this.detectPostHit(dt, this.physics.lastEvents);
      this.resolveControlledBallContact(input);
      this.possessionRules.update(dt);
      this.updateBallTravelState(dt);
      this.keepers.update(dt);
      this.updatePossessionStats(dt);
    }
    const previousScore = `${this.state.score.home}:${this.state.score.away}`;
    this.matchRules.update(dt);
    if (`${this.state.score.home}:${this.state.score.away}` !== previousScore) {
      this.syncPhysicsToState();
      this.audio.play("goal", 0.06);
    }
    for (const unit of this.state.players) {
      if (unit.tackleCooldown > 0) unit.tackleCooldown = Math.max(0, unit.tackleCooldown - dt);
      if (unit.recoveryTimer > 0) unit.recoveryTimer = Math.max(0, unit.recoveryTimer - dt);
      if (unit.actionTimer > 0) unit.actionTimer = Math.max(0, unit.actionTimer - dt);
      this.animations.get(unit.id)?.update(Boolean(Math.hypot(unit.vx, unit.vy)), unit.hasPossession, Math.hypot(unit.vx, unit.vy));
    }
    this.input.endFrame();
  }

  updateControlledPlayer(input, dt = MATCH_CONFIG.physics.fixedDt) {
    const unit = this.state.controlledPlayer;
    unit.previousX = unit.x;
    unit.previousY = unit.y;
    const isMoving = Boolean(input.axis.moving);
    const canSprint = input.sprint && isMoving && unit.stamina > MATCH_CONFIG.controls.minSprintStamina;
    if (canSprint) {
      unit.stamina = Math.max(0, unit.stamina - MATCH_CONFIG.controls.staminaDrainPerSecond * dt);
    } else {
      unit.stamina = Math.min(1, unit.stamina + MATCH_CONFIG.controls.staminaRecoverPerSecond * dt);
    }
    const sprintScale =
      unit.stamina > MATCH_CONFIG.controls.minSprintStamina ? 1 : MATCH_CONFIG.controls.exhaustedSprintSpeedScale;
    const targetSpeed = canSprint
      ? MATCH_CONFIG.controls.sprintSpeed * sprintScale
      : MATCH_CONFIG.controls.walkSpeed + unit.speed * 12;
    const recoveryScale = unit.recoveryTimer > 0 ? MATCH_CONFIG.controls.tackleRecoverySpeedScale : 1;
    unit.vx = input.axis.x * targetSpeed * recoveryScale;
    unit.vy = input.axis.y * targetSpeed * recoveryScale;
    if (isMoving) unit.facing = input.axis.x < -0.1 ? -1 : input.axis.x > 0.1 ? 1 : unit.facing;
    this.tryCollectControlledBall(input.pass || input.shoot ? MATCH_CONFIG.controls.ballPlayRadius : MATCH_CONFIG.controls.controlledTouchRadius);

    if (input.pass && unit.hasPossession && !unit.pendingAction) {
      const target = findBestPasserTarget(this.state, unit);
      if (target) this.queueBallAction(unit, leadPassTarget(unit, target), MATCH_CONFIG.controls.passPower, "pass", target);
    }
    MatchGame.prototype.updateControlledShotCharge.call(this, unit, input, dt);
    if (input.tackle) {
      const tackleResult = this.tackles.tryTackle(unit, input.axis);
      if (tackleResult !== "none") this.audio.play("tackle", 0.035);
    }
  }

  updateControlledShotCharge(unit, input, dt) {
    if ((!unit.hasPossession || unit.pendingAction) && unit.shotCharging) {
      this.cancelShotCharge(unit);
      return;
    }
    if (input.shootPressed && unit.hasPossession && !unit.pendingAction && !unit.shotCharging) {
      unit.shotCharging = true;
      unit.shotChargeTimer = 0;
      unit.action = "shoot";
      unit.actionTimer = MATCH_CONFIG.controls.shotAnimationDuration;
      this.state.addEvent(`${unit.name} charges shot`, "shot");
    }
    if (!unit.shotCharging) return;

    unit.shotChargeTimer = Math.min(MATCH_CONFIG.controls.maxShotCharge, unit.shotChargeTimer + dt);
    unit.action = "shoot";
    unit.actionTimer = Math.max(unit.actionTimer, 0.08);

    const tapRelease = input.shootPressed && !input.shootHeld;
    const shouldRelease =
      input.shootReleased || tapRelease || unit.shotChargeTimer >= MATCH_CONFIG.controls.maxShotCharge;
    if (!shouldRelease) return;

    const charge = Math.max(
      tapRelease ? MATCH_CONFIG.controls.tapShotCharge : MATCH_CONFIG.controls.minShotCharge,
      unit.shotChargeTimer,
    );
    unit.shotCharging = false;
    unit.shotChargeTimer = 0;
    const shot = this.createShotPlan(unit, input.axis, charge);
    this.queueBallAction(unit, shot.target, shot.power, "shot", null, shot);
  }

  cancelShotCharge(unit) {
    unit.shotCharging = false;
    unit.shotChargeTimer = 0;
    if (unit.action === "shoot" && !unit.pendingAction) {
      unit.action = "idle";
      unit.actionTimer = 0;
    }
  }

  resolveControlledBallContact(input) {
    if (this.tryCollectControlledBall(MATCH_CONFIG.controls.controlledTouchRadius)) return;
    if (this.tryControlledCarriedBallContact(input)) return;
    this.tryShoulderContest(input);
  }

  tryCollectControlledBall(radius) {
    if (this.state.possession.ownerId) return false;
    const unit = this.state.controlledPlayer;
    const pointDistance = Math.hypot(unit.x - this.state.ball.x, unit.y - this.state.ball.y);
    const sweptDistance = distanceToSegment(
      { x: this.state.ball.x, y: this.state.ball.y },
      { x: unit.previousX ?? unit.x, y: unit.previousY ?? unit.y },
      { x: unit.x, y: unit.y },
    );
    const distance = Math.min(pointDistance, sweptDistance);
    if (distance > radius) return false;

    this.state.possession.looseTimer = 0;
    this.state.ball.touchQuality = this.firstTouchQuality(unit, distance);
    this.possessionRules.setOwner(unit);
    this.syncBallToOwner(unit);
    this.state.addEvent(`${unit.name} takes a touch`, "neutral");
    return true;
  }

  firstTouchQuality(unit, distance) {
    const ballSpeed = Math.hypot(this.state.ball.vx, this.state.ball.vy);
    const control = unit.dribble * 0.08 + unit.speed * 0.025;
    const pressure = Math.max(0, (distance - MATCH_CONFIG.controls.possessionRadius) / MATCH_CONFIG.controls.controlledTouchRadius);
    const pacePenalty = Math.min(0.32, ballSpeed / 1800);
    return Math.max(0.45, Math.min(1, 0.58 + control - pressure * 0.22 - pacePenalty));
  }

  tryControlledCarriedBallContact(input) {
    const unit = this.state.controlledPlayer;
    const owner = this.state.players.find((player) => player.id === this.state.possession.ownerId);
    if (!owner || owner === unit) return false;

    const pointDistance = Math.hypot(unit.x - this.state.ball.x, unit.y - this.state.ball.y);
    const sweptDistance = distanceToSegment(
      { x: this.state.ball.x, y: this.state.ball.y },
      { x: unit.previousX ?? unit.x, y: unit.previousY ?? unit.y },
      { x: unit.x, y: unit.y },
    );
    const distance = Math.min(pointDistance, sweptDistance);
    if (distance > MATCH_CONFIG.controls.controlledTouchRadius) return false;

    if (owner.side === unit.side) {
      this.possessionRules.setOwner(unit, { touchQuality: this.firstTouchQuality(unit, distance) });
      this.syncBallToOwner(unit);
      this.state.addEvent(`${unit.name} takes over`, "neutral");
      return true;
    }

    const axisX = input.axis?.moving ? input.axis.x : unit.facing;
    const axisY = input.axis?.moving ? input.axis.y : 0;
    const challengePower = distance <= MATCH_CONFIG.controls.shoulderContestRadius ? 1 : 0.72;
    const vx = axisX * 190 * challengePower + unit.vx * 0.28;
    const vy = axisY * 190 * challengePower + unit.vy * 0.28;
    this.possessionRules.clear(0.03);
    this.state.ball.controlState = "loose";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = 0.58;
    this.state.ball.vx = vx;
    this.state.ball.vy = vy;
    this.physics.setBodyPosition(this.ballBody.body, this.state.ball.x, this.state.ball.y);
    this.ballBody.kick(vx, vy);
    this.state.addEvent(`${unit.name} challenges for it`, "defense");
    return true;
  }

  tryShoulderContest(input) {
    const unit = this.state.controlledPlayer;
    const owner = this.state.players.find((player) => player.id === this.state.possession.ownerId);
    if (!owner || owner.side === unit.side || !input.axis.moving) return false;

    this.syncBallToOwner(owner);
    const distance = Math.hypot(unit.x - this.state.ball.x, unit.y - this.state.ball.y);
    if (distance > MATCH_CONFIG.controls.shoulderContestRadius) return false;

    const vx = input.axis.x * 220 + unit.vx * 0.35;
    const vy = input.axis.y * 220 + unit.vy * 0.35;
    this.possessionRules.clear(0.06);
    this.state.ball.controlState = "loose";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = 0.55;
    this.state.ball.vx = vx;
    this.state.ball.vy = vy;
    this.physics.setBodyPosition(this.ballBody.body, this.state.ball.x, this.state.ball.y);
    this.ballBody.kick(vx, vy);
    this.state.addEvent(`${unit.name} knocks it loose`, "defense");
    return true;
  }

  updateAI(dt) {
    this.teamAI.update(dt);
    for (const unit of this.state.players) {
      if (unit === this.state.controlledPlayer) continue;
      const velocity = this.teamAI.velocityFor(unit);
      const recoveryScale = unit.recoveryTimer > 0 ? MATCH_CONFIG.controls.tackleRecoverySpeedScale : 1;
      unit.vx = velocity.vx * recoveryScale;
      unit.vy = velocity.vy * recoveryScale;
    }
  }

  updateAIActions(dt) {
    const owner = this.state.players.find((unit) => unit.id === this.state.possession.ownerId);
    if (!owner || owner === this.state.controlledPlayer || owner.side !== "away" || owner.isKeeper || owner.pendingAction) return;

    owner.decisionTimer = Math.max(0, owner.decisionTimer - dt);
    if (owner.decisionTimer > 0) return;
    owner.decisionTimer = MATCH_CONFIG.controls.aiDecisionCooldown + Math.random() * 0.45;

    const goalX = -MATCH_CONFIG.pitch.width / 2 - 40;
    const distanceToGoal = Math.hypot(owner.x - goalX, owner.y);
    const clearShot = distanceToGoal < 240 && Math.abs(owner.y) < MATCH_CONFIG.pitch.goalWidth * 0.8;
    if (clearShot || (owner.role === "ST" && distanceToGoal < 310 && Math.random() > 0.35)) {
      const shot = this.createShotPlan(owner, { x: owner.side === "home" ? 1 : -1, y: 0, moving: false });
      this.queueBallAction(owner, shot.target, shot.power * 0.86, "shot", null, shot);
      return;
    }

    const target = findBestPasserTarget(this.state, owner);
    if (target && Math.random() > 0.45) {
      this.queueBallAction(owner, leadPassTarget(owner, target), MATCH_CONFIG.controls.passPower * 0.82, "pass", target);
    }
  }

  queueBallAction(kicker, target, power, eventType, intendedReceiver = null, actionMeta = null) {
    const action = eventType === "shot" ? "shoot" : "pass";
    const contactDelay =
      eventType === "shot" ? MATCH_CONFIG.controls.shotContactDelay : MATCH_CONFIG.controls.passContactDelay;
    const animationDuration =
      eventType === "shot" ? MATCH_CONFIG.controls.shotAnimationDuration : MATCH_CONFIG.controls.passAnimationDuration;
    kicker.action = action;
    kicker.actionTimer = animationDuration;
    kicker.pendingAction = {
      target: { x: target.x, y: target.y },
      power,
      eventType,
      intendedReceiver,
      actionMeta,
      releaseTimer: contactDelay,
    };
    this.state.addEvent(eventType === "shot" ? `${kicker.name} winds up` : `${kicker.name} sets pass`, eventType);
    return kicker.pendingAction;
  }

  processQueuedActions(dt) {
    for (const unit of this.state.players) {
      const pending = unit.pendingAction;
      if (!pending) continue;
      const ownsBall = this.state.possession.ownerId === unit.id;
      if (!ownsBall) {
        unit.pendingAction = null;
        continue;
      }
      pending.releaseTimer -= dt;
      if (pending.releaseTimer > 0) continue;
      unit.pendingAction = null;
      this.kickBallToward(
        unit,
        pending.target,
        pending.power,
        pending.eventType,
        pending.intendedReceiver,
        pending.actionMeta,
      );
    }
  }

  updatePossessionStats(dt) {
    const side = this.state.possession.side;
    if (side && this.state.stats[side]) {
      this.state.stats[side].possessionTime += dt;
    }
  }

  updateBallTravelState(dt) {
    if (!this.state.possession.ownerId) {
      this.state.ball.controlTimer += dt;
    }
  }

  createShotPlan(kicker, axis = { x: 0, y: 0, moving: false }, chargeSeconds = MATCH_CONFIG.controls.maxShotCharge) {
    const attackingDirection = kicker.side === "home" ? 1 : -1;
    const goalX = attackingDirection * (MATCH_CONFIG.pitch.width / 2 + 40);
    const inputAimY = Math.max(-1, Math.min(1, axis.y || 0)) * MATCH_CONFIG.controls.shotAimHeight;
    const shotSkill = Math.max(0, Math.min(1, (kicker.shot || 5) / 10));
    const speed = Math.hypot(kicker.vx, kicker.vy);
    const balance = Math.max(0.45, 1 - Math.min(0.42, speed / (MATCH_CONFIG.controls.sprintSpeed * 2.8)));
    const touch = this.state.ball.touchQuality || 1;
    const quality = Math.max(0.35, Math.min(1, shotSkill * 0.68 + balance * 0.2 + touch * 0.12));
    const seed = String(kicker.id || kicker.name || "").split("").reduce((total, char) => total + char.charCodeAt(0), 0);
    const errorSign = seed % 2 === 0 ? 1 : -1;
    const error = errorSign * (1 - quality) * MATCH_CONFIG.controls.maxShotError;
    const powerScale = Math.max(
      MATCH_CONFIG.controls.minShotPowerScale,
      Math.min(MATCH_CONFIG.controls.maxShotPowerScale, 0.78 + shotSkill * 0.28 + balance * 0.08),
    );
    const chargeRatio = Math.max(
      0,
      Math.min(1, chargeSeconds / Math.max(MATCH_CONFIG.controls.maxShotCharge, MATCH_CONFIG.controls.minShotCharge)),
    );
    const chargePowerScale =
      MATCH_CONFIG.controls.minShotChargePowerScale + (1 - MATCH_CONFIG.controls.minShotChargePowerScale) * chargeRatio;
    return {
      target: { x: goalX, y: inputAimY + error },
      power: MATCH_CONFIG.controls.shotPower * powerScale * chargePowerScale,
      quality,
      balance,
      charge: chargeRatio,
    };
  }

  updatePhysics(dt) {
    for (const unit of this.state.players) {
      const body = this.playerBodies.get(unit.id);
      body.move(unit.vx, unit.vy);
    }

    if (this.state.possession.ownerId && this.ballBody?.body) {
      const owner = this.state.players.find((unit) => unit.id === this.state.possession.ownerId);
      if (owner) {
        const x =
          owner.isKeeper && this.state.ball.controlState === "keeper-held"
            ? owner.x + owner.facing * 16
            : owner.x + owner.facing * MATCH_CONFIG.controls.dribbleDistance;
        const y = owner.isKeeper && this.state.ball.controlState === "keeper-held" ? owner.y - 6 : owner.y;
        this.physics.setBodyPosition(this.ballBody.body, x, y);
      }
    }

    this.physics.step(dt);

    for (const body of this.playerBodies.values()) body.syncFromPhysics();
    this.resolvePlayerBodyCollisions();
    if (!this.state.possession.ownerId) {
      this.ballBody.syncFromPhysics();
      this.applyShotCurve(dt);
    }
  }

  resolvePlayerBodyCollisions() {
    const { physics, pitch } = MATCH_CONFIG;
    const minDistance = physics.playerBodySeparationRadiusPx;
    const strength = physics.playerBodySeparationStrength;
    const iterations = physics.playerBodySeparationIterations;
    const halfW = pitch.width / 2 - minDistance * 0.5;
    const halfH = pitch.height / 2 - minDistance * 0.5;
    const moved = new Set();

    for (let pass = 0; pass < iterations; pass += 1) {
      for (let i = 0; i < this.state.players.length; i += 1) {
        const a = this.state.players[i];
        for (let j = i + 1; j < this.state.players.length; j += 1) {
          const b = this.state.players[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distance = Math.hypot(dx, dy);
          if (distance >= minDistance) continue;

          const safeDistance = distance || 1;
          const nx = distance ? dx / safeDistance : ((i + j) % 2 === 0 ? 1 : -1);
          const ny = distance ? dy / safeDistance : 0;
          const correction = ((minDistance - distance) * strength) / 2;
          a.x -= nx * correction;
          a.y -= ny * correction;
          b.x += nx * correction;
          b.y += ny * correction;
          a.x = Math.max(-halfW, Math.min(halfW, a.x));
          a.y = Math.max(-halfH, Math.min(halfH, a.y));
          b.x = Math.max(-halfW, Math.min(halfW, b.x));
          b.y = Math.max(-halfH, Math.min(halfH, b.y));
          a.vx *= 0.94;
          a.vy *= 0.94;
          b.vx *= 0.94;
          b.vy *= 0.94;
          moved.add(a);
          moved.add(b);
        }
      }
    }

    for (const unit of moved) {
      this.playerBodies.get(unit.id)?.setPosition(unit.x, unit.y);
    }
  }

  applyShotCurve(dt) {
    if (this.state.ball.controlState !== "shot-travel") return false;
    if ((this.state.ball.shotQuality || 0) < MATCH_CONFIG.controls.minCurveShotQuality) return false;
    const speed = Math.hypot(this.state.ball.vx, this.state.ball.vy);
    if (speed < 180 || !this.state.ball.spin) return false;

    const curve = this.state.ball.spin * MATCH_CONFIG.controls.shotCurveStrength * dt;
    const perpendicularX = -this.state.ball.vy / speed;
    const perpendicularY = this.state.ball.vx / speed;
    const vx = this.state.ball.vx + perpendicularX * curve;
    const vy = this.state.ball.vy + perpendicularY * curve;
    this.state.ball.vx = vx;
    this.state.ball.vy = vy;
    this.ballBody?.kick(vx, vy);
    return true;
  }

  detectPostHit(dt, collisionEvents = this.physics?.lastEvents || []) {
    if (this.state.postHitCooldown > 0) {
      this.state.postHitCooldown = Math.max(0, this.state.postHitCooldown - dt);
      return false;
    }
    const hitFromEvent = this.physics?.collisionEvents?.hasPair?.(collisionEvents, "ball", "post");
    if (this.state.possession.ownerId || (!hitFromEvent && !this.physics.postBodies.length)) return false;

    const ballSpeed = Math.hypot(this.state.ball.vx, this.state.ball.vy);
    if (ballSpeed < 80) return false;

    const hit = hitFromEvent || this.physics.postBodies.some((postBody) => {
      const post = this.physics.getBodyPixels(postBody);
      return Math.hypot(post.x - this.state.ball.x, post.y - this.state.ball.y) <= MATCH_CONFIG.physics.postHitRadiusPx;
    });
    if (!hit) return false;

    this.state.postHitCooldown = MATCH_CONFIG.physics.postHitCooldown;
    this.state.addEvent("Off the post", "danger");
    this.audio.play("post", 0.05);
    return true;
  }

  kickBallToward(kicker, target, power, eventType, intendedReceiver = null, actionMeta = null) {
    const dx = target.x - kicker.x;
    const dy = target.y - kicker.y;
    const length = Math.hypot(dx, dy) || 1;
    const vx = (dx / length) * power;
    const vy = (dy / length) * power;
    kicker.action = eventType === "shot" ? "shoot" : "pass";
    kicker.actionTimer = eventType === "shot" ? 0.34 : 0.24;
    this.possessionRules.clear(eventType === "shot" ? 0.25 : 0.12);
    this.state.possession.intendedReceiverId = intendedReceiver?.id || null;
    this.state.possession.passTarget = eventType === "pass" ? { x: target.x, y: target.y } : null;
    this.state.ball.controlState = eventType === "shot" ? "shot-travel" : "pass-travel";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = eventType === "shot" ? 0.85 : 0.95;
    this.state.ball.shotQuality = eventType === "shot" ? actionMeta?.quality || 0.75 : 1;
    this.state.ball.shotTarget = eventType === "shot" ? { x: target.x, y: target.y } : null;
    this.state.ball.spin =
      eventType === "shot"
        ? (actionMeta?.quality || 0.75) * (kicker.side === "home" ? 1 : -1)
        : 0.32 * (dy >= 0 ? 1 : -1);
    if (eventType === "shot") {
      this.state.cameraPunchTimer = MATCH_CONFIG.camera.shotPunchDuration;
      this.state.cameraPunchDuration = MATCH_CONFIG.camera.shotPunchDuration;
      this.state.cameraPunchZoom = MATCH_CONFIG.camera.shotPunchZoom;
    }
    if (eventType === "shot") this.state.stats[kicker.side].shots += 1;
    if (eventType === "pass") this.state.stats[kicker.side].passAttempts += 1;
    this.audio?.play(eventType === "shot" ? "kick" : "pass", eventType === "shot" ? 0.05 : 0.035);
    this.physics.setBodyPosition(this.ballBody.body, kicker.x + (dx / length) * 22, kicker.y + (dy / length) * 22);
    this.ballBody.kick(vx, vy);
    this.state.ball.vx = vx;
    this.state.ball.vy = vy;
    this.state.addEvent(eventType === "shot" ? `${kicker.name} shoots` : `${kicker.name} passes`, eventType);
  }

  syncBallToOwner(owner) {
    const speed = Math.hypot(owner.vx, owner.vy);
    const sprinting = speed > 330;
    const control = Math.max(0, Math.min(1, (owner.dribble || 4) / 10));
    const risk = sprinting ? 1 - control : Math.max(0, 0.55 - control) * 0.35;
    const distance =
      (sprinting ? MATCH_CONFIG.controls.sprintDribbleDistance : MATCH_CONFIG.controls.dribbleDistance) +
      risk * MATCH_CONFIG.controls.lowControlDribblePenalty;
    const x = owner.x + owner.facing * distance;
    const y = owner.y;
    this.state.ball.x = x;
    this.state.ball.y = y;
    this.state.ball.vx = owner.vx;
    this.state.ball.vy = owner.vy;
    this.state.ball.controlState = speed > 330 ? "sprint-dribble" : speed > 24 ? "close-dribble" : "controlled";
    this.state.ball.controlTimer = 0;
    this.state.ball.touchQuality = Math.max(0.45, Math.min(1, 1 - risk * 0.42));
    if (this.ballBody?.body) {
      this.physics.setBodyPosition(this.ballBody.body, x, y);
      this.ballBody.kick(owner.vx, owner.vy);
    }
  }

  syncBallBodyToState() {
    if (!this.ballBody?.body) return;
    this.physics.setBodyPosition(this.ballBody.body, this.state.ball.x, this.state.ball.y);
    this.ballBody.kick(this.state.ball.vx, this.state.ball.vy);
  }

  syncPhysicsToState() {
    for (const unit of this.state.players) {
      this.playerBodies.get(unit.id)?.setPosition(unit.x, unit.y);
    }
    this.ballBody?.setPosition(this.state.ball.x, this.state.ball.y);
  }

  destroy() {
    this.destroyed = true;
    this.input.destroy();
    this.audio.destroy();
    this.renderer.destroy();
  }
}
