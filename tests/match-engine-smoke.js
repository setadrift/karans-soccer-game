const assert = require("assert");

async function run() {
  const [
    { MatchState },
    { PhysicsWorld },
    { TeamAI },
    { PossessionRules },
    { MatchRules },
    { FoulsAndTackles },
    { KeeperRules },
    { findBestPasserTarget, leadPassTarget, scoreLaneBlocked, distanceToPassLane },
    { classifyPitchZone },
    { separate },
    { AnimationStateMachine },
    { MatchGame },
    { CameraController },
    { MatchAudio },
    { InputController },
    { tackleFeedbackMeta },
    { ballTravelMeta },
    { MATCH_CONFIG },
    pixi,
    yuka,
  ] = await Promise.all([
    import("../src/match/MatchState.mjs"),
    import("../src/match/physics/PhysicsWorld.mjs"),
    import("../src/match/ai/TeamAI.mjs"),
    import("../src/match/rules/PossessionRules.mjs"),
    import("../src/match/rules/MatchRules.mjs"),
    import("../src/match/rules/FoulsAndTackles.mjs"),
    import("../src/match/rules/KeeperRules.mjs"),
    import("../src/match/ai/PassingModel.mjs"),
    import("../src/match/ai/PitchZones.mjs"),
    import("../src/match/ai/Steering.mjs"),
    import("../src/match/animation/AnimationStateMachine.mjs"),
    import("../src/match/MatchGame.mjs"),
    import("../src/match/CameraController.mjs"),
    import("../src/match/audio/MatchAudio.mjs"),
    import("../src/match/InputController.mjs"),
    import("../src/match/render/ActionFeedback.mjs"),
    import("../src/match/render/BallSprite.mjs"),
    import("../src/match/MatchConfig.mjs"),
    import("pixi.js"),
    import("yuka"),
  ]);

  assert.equal(typeof pixi.Application, "function", "Pixi Application should be importable");
  assert.equal(typeof yuka.EntityManager, "function", "Yuka EntityManager should be importable");
  const noAudio = new MatchAudio(null);
  assert.equal(noAudio.play("kick"), false, "audio manager should safely no-op without Web Audio");
  assert.equal(await noAudio.startAmbience(), false, "ambience should safely no-op without Web Audio");
  assert.equal(noAudio.ambienceRequested, true, "ambience request should be tracked for later unlock");
  const inputTarget = {
    addEventListener() {},
    removeEventListener() {},
  };
  const virtualInput = new InputController(inputTarget);
  virtualInput.setVirtualAxis(1, -1);
  virtualInput.setVirtualSprint(true);
  virtualInput.pressVirtualAction("pass");
  const virtualSnapshot = virtualInput.snapshot();
  assert.equal(virtualSnapshot.axis.moving, true, "virtual touch axis should mark movement active");
  assert.ok(virtualSnapshot.axis.x > 0 && virtualSnapshot.axis.y < 0, "virtual touch axis should preserve direction");
  assert.equal(virtualSnapshot.sprint, true, "virtual sprint should feed input snapshot");
  assert.equal(virtualSnapshot.pass, true, "virtual pass should feed input snapshot");
  assert.equal(virtualInput.snapshot().pass, false, "virtual action should be consumed after one snapshot");
  virtualInput.handleKeyDown({ key: "k" });
  const shootHoldSnapshot = virtualInput.snapshot();
  assert.equal(shootHoldSnapshot.shootPressed, true, "shoot keydown should expose shoot pressed");
  assert.equal(shootHoldSnapshot.shootHeld, true, "held shoot key should expose charging state");
  virtualInput.handleKeyUp({ key: "k" });
  const shootReleaseSnapshot = virtualInput.snapshot();
  assert.equal(shootReleaseSnapshot.shootReleased, true, "shoot keyup should expose release state");
  virtualInput.handleKeyDown({ key: "p" });
  assert.equal(virtualInput.snapshot().debugToggle, true, "P key should toggle physics debug in input snapshot");

  const selectedPlayer = {
    id: "kylian-mbappe",
    name: "Kylian Mbappe",
    position: "LW",
    grade: 120,
    speed: 10,
    shot: 9,
    dribble: 9,
    defense: 4,
  };
  const unlockedPlayers = [
    selectedPlayer,
    { id: "buffon", name: "Buffon", position: "G", grade: 117, speed: 4, shot: 2, dribble: 4, defense: 10 },
    { id: "messi", name: "Messi", position: "RW", grade: 119, speed: 8, shot: 9, dribble: 10, defense: 4 },
  ];

  const state = new MatchState(selectedPlayer, { unlockedPlayers, wins: 4 });
  assert.equal(state.debugPhysics, false, "physics debug should default off");
  assert.ok(state.pauseTimer > 0, "match should start with a kickoff presentation pause");
  assert.ok(state.openingFlashTimer > 0, "match should start with opening lineup flash");
  assert.ok(state.lineupSummary.includes("LW Kylian Mbappe"), "lineup summary should include controlled starter role");
  assert.equal(state.homeTeam.length, 11, "home team should have 11 units");
  assert.equal(state.awayTeam.length, 11, "away team should have 11 units");
  assert.equal(state.controlledPlayer.playerId, selectedPlayer.id, "selected player should be controlled");
  assert.equal(state.controlledPlayer.role, "LW", "selected winger should be placed in a winger slot");
  assert.equal(state.controlledPlayer.isKeeper, false, "selected outfield player should not become keeper");
  assert.ok(state.players.some((unit) => unit.isKeeper), "state should include keepers");
  assert.equal(
    classifyPitchZone({ x: 260, y: 0 }, "home").third,
    "attacking-third",
    "home-side zone classifier should identify attacking third",
  );
  assert.equal(
    classifyPitchZone({ x: 260, y: 0 }, "away").third,
    "defensive-third",
    "away-side zone classifier should flip thirds by attacking direction",
  );
  assert.equal(classifyPitchZone({ x: 0, y: 0 }, "home").third, "middle-third", "center pitch should be middle third");
  assert.equal(classifyPitchZone({ x: 0, y: -300 }, "home").lane, "wide-lane", "touchline areas should classify as wide lanes");
  assert.equal(classifyPitchZone({ x: 0, y: 120 }, "home").lane, "half-space", "inside channels should classify as half spaces");
  assert.equal(classifyPitchZone({ x: 0, y: 0 }, "home").lane, "central-lane", "center channel should classify as central lane");
  assert.equal(
    classifyPitchZone({ x: MATCH_CONFIG.pitch.width / 2 - 20, y: 0 }, "home").penaltyBox,
    "attacking-box",
    "attacking penalty area should classify as attacking box",
  );
  const debugGameStub = {
    state,
    input: { snapshot: () => ({ debugToggle: true }), endFrame() {} },
    matchRules: { update() {} },
    animations: new Map(state.players.map((unit) => [unit.id, { update() {} }])),
  };
  MatchGame.prototype.update.call(debugGameStub, 1 / 60);
  assert.equal(state.debugPhysics, true, "match update should toggle physics debug state");
  assert.equal(state.eventLog[0].label, "Physics debug on", "debug toggle should add a match event");
  state.debugPhysics = false;

  state.controlledPlayer.stamina = 1;
  MatchGame.prototype.updateControlledPlayer.call(
    { state, tryCollectControlledBall() {} },
    { axis: { x: 1, y: 0, moving: true }, sprint: true, pass: false, shoot: false, tackle: false },
    1,
  );
  assert.ok(state.controlledPlayer.stamina < 1, "sprinting should drain controlled player stamina");
  assert.equal(state.controlledPlayer.vx, MATCH_CONFIG.controls.sprintSpeed, "fresh sprint should use full sprint speed");
  state.controlledPlayer.stamina = 0.01;
  MatchGame.prototype.updateControlledPlayer.call(
    { state, tryCollectControlledBall() {} },
    { axis: { x: 1, y: 0, moving: true }, sprint: true, pass: false, shoot: false, tackle: false },
    1 / 60,
  );
  assert.equal(
    state.controlledPlayer.vx,
    MATCH_CONFIG.controls.walkSpeed + state.controlledPlayer.speed * 12,
    "exhausted player should fall back to normal run speed",
  );
  MatchGame.prototype.updateControlledPlayer.call(
    { state, tryCollectControlledBall() {} },
    { axis: { x: 0, y: 0, moving: false }, sprint: false, pass: false, shoot: false, tackle: false },
    1,
  );
  assert.ok(state.controlledPlayer.stamina > 0.01, "not sprinting should recover stamina");

  const queuedActionState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const queuedActionPossession = new PossessionRules(queuedActionState);
  queuedActionPossession.setOwner(queuedActionState.controlledPlayer);
  const queuedTarget = queuedActionState.homeTeam.find((unit) => unit !== queuedActionState.controlledPlayer && !unit.isKeeper);
  queuedTarget.x = queuedActionState.controlledPlayer.x + 140;
  queuedTarget.y = queuedActionState.controlledPlayer.y + 20;
  const queuedGame = {
    state: queuedActionState,
    tryCollectControlledBall() {},
    queueBallAction: MatchGame.prototype.queueBallAction,
  };
  MatchGame.prototype.updateControlledPlayer.call(
    queuedGame,
    { axis: { x: 1, y: 0, moving: true }, sprint: false, pass: true, shoot: false, tackle: false },
    1 / 60,
  );
  assert.equal(queuedActionState.controlledPlayer.action, "pass", "pass input should enter pass wind-up animation");
  assert.ok(queuedActionState.controlledPlayer.pendingAction, "pass input should queue release until contact frame");
  assert.equal(queuedActionState.possession.ownerId, queuedActionState.controlledPlayer.id, "queued pass should keep possession before contact");
  let queuedKick = null;
  const queuedReleaseGame = {
    state: queuedActionState,
    kickBallToward(kicker, target, power, eventType, intendedReceiver) {
      queuedKick = { kicker, target, power, eventType, intendedReceiver };
      queuedActionPossession.clear(0.12);
    },
  };
  MatchGame.prototype.processQueuedActions.call(queuedReleaseGame, MATCH_CONFIG.controls.passContactDelay + 0.01);
  assert.ok(queuedKick, "queued pass should release on contact frame");
  assert.equal(queuedKick.eventType, "pass", "queued release should preserve action type");
  assert.equal(queuedActionState.controlledPlayer.pendingAction, null, "queued action should clear after release");

  const chargedShotState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const chargedShotPossession = new PossessionRules(chargedShotState);
  chargedShotPossession.setOwner(chargedShotState.controlledPlayer);
  let chargedShotQueued = null;
  const chargedShotGame = {
    state: chargedShotState,
    createShotPlan: MatchGame.prototype.createShotPlan,
    cancelShotCharge: MatchGame.prototype.cancelShotCharge,
    queueBallAction(kicker, target, power, eventType, intendedReceiver, actionMeta) {
      chargedShotQueued = { kicker, target, power, eventType, intendedReceiver, actionMeta };
    },
  };
  MatchGame.prototype.updateControlledShotCharge.call(
    chargedShotGame,
    chargedShotState.controlledPlayer,
    {
      axis: { x: 1, y: 0, moving: true },
      shootPressed: true,
      shootHeld: true,
      shootReleased: false,
    },
    0.1,
  );
  assert.equal(chargedShotState.controlledPlayer.shotCharging, true, "holding shoot should start shot charge");
  assert.equal(chargedShotQueued, null, "held shoot should not release before keyup");
  MatchGame.prototype.updateControlledShotCharge.call(
    chargedShotGame,
    chargedShotState.controlledPlayer,
    {
      axis: { x: 1, y: 0, moving: true },
      shootPressed: false,
      shootHeld: true,
      shootReleased: false,
    },
    0.55,
  );
  MatchGame.prototype.updateControlledShotCharge.call(
    chargedShotGame,
    chargedShotState.controlledPlayer,
    {
      axis: { x: 1, y: 0, moving: true },
      shootPressed: false,
      shootHeld: false,
      shootReleased: true,
    },
    0.01,
  );
  assert.ok(chargedShotQueued, "releasing a charged shot should queue the contact-frame shot");
  assert.equal(chargedShotQueued.eventType, "shot", "charged release should queue a shot");
  assert.ok(chargedShotQueued.actionMeta.charge > 0.5, "charged shot should preserve charge ratio");
  assert.equal(chargedShotState.controlledPlayer.shotCharging, false, "charged release should clear charge state");

  const ai = new TeamAI(state);
  ai.update(1 / 60);
  assert.equal(typeof state.teamStates.home, "string", "team AI should set home tactical state");
  assert.equal(typeof state.teamStates.away, "string", "team AI should set away tactical state");
  assert.equal(state.teamStates.home, "set-piece-reset", "opening pause should expose set-piece reset phase");
  assert.ok(
    state.homeTeam.filter((unit) => !unit.isKeeper).every((unit) => unit.aiState === "hold-shape"),
    "outfield players should hold shape during set-piece reset",
  );
  assert.ok(state.players.every((unit) => typeof unit.aiState === "string"), "every player should expose an AI role state");
  const aiVelocity = ai.velocityFor(state.awayTeam.find((unit) => !unit.isKeeper));
  assert.equal(typeof aiVelocity.vx, "number", "AI should produce velocity x");
  assert.equal(typeof aiVelocity.vy, "number", "AI should produce velocity y");
  state.pauseTimer = 0;
  state.openingFlashTimer = 0;
  state.possession.side = "home";
  state.ball.x = 120;
  state.ball.y = -40;
  ai.update(1 / 60);
  assert.equal(state.tacticalZones.home.third, "middle-third", "team AI should publish the ball third it uses");
  assert.equal(state.tacticalZones.home.lane, "central-lane", "team AI should publish the ball lane it uses");
  assert.equal(state.teamStates.home, "build-up", "home possession should enter build-up before final third");
  assert.ok(state.homeTeam.filter((unit) => unit.aiState === "overlap").length >= 4, "wide players should use overlap lanes in possession");
  const homeLeftWing = state.homeTeam.find((unit) => unit.role === "LW");
  const homeMidfielder = state.homeTeam.find((unit) => unit.role === "CM");
  assert.ok(
    Math.abs(ai.velocityFor(homeLeftWing).vy) >= Math.abs(ai.velocityFor(homeMidfielder).vy) * 0.4,
    "wide support should preserve visible lane separation",
  );
  const spacingUnit = state.homeTeam.find((unit) => unit.role === "CM");
  const nearbyTeammate = state.homeTeam.find((unit) => unit !== spacingUnit && !unit.isKeeper);
  spacingUnit.x = 40;
  spacingUnit.y = 10;
  nearbyTeammate.x = 22;
  nearbyTeammate.y = 10;
  const spacingForce = separate(spacingUnit, state.homeTeam, MATCH_CONFIG.controls.aiSeparationRadius, MATCH_CONFIG.controls.aiSeparationStrength);
  assert.ok(spacingForce.vx > 0, "separation steering should push away from a close teammate");
  const spacedVelocity = ai.velocityFor(spacingUnit);
  assert.ok(
    Math.hypot(spacedVelocity.vx, spacedVelocity.vy) <= MATCH_CONFIG.controls.walkSpeed + spacingUnit.speed * 8,
    "team AI should cap spacing-blended velocity",
  );

  state.possession.side = "away";
  state.ball.x = -20;
  state.ball.y = 20;
  ai.update(1 / 60);
  assert.equal(state.tacticalZones.away.third, "middle-third", "away AI should publish side-aware tactical zone");
  assert.equal(state.teamStates.home, "transition-defense", "home should recover immediately after losing possession");
  assert.equal(state.teamStates.away, "transition-attack", "away should break forward immediately after winning possession");
  assert.ok(state.homeTeam.some((unit) => unit.aiState === "recover"), "defenders should recover in transition defense");
  const awayRunner = state.awayTeam.find((unit) => unit.aiState === "break-forward");
  assert.ok(awayRunner, "attackers should make forward transition runs");
  const awayRunnerVelocity = ai.velocityFor(awayRunner);
  assert.ok(awayRunnerVelocity.vx < 0, "away transition runner should break toward the home goal");
  ai.update(MATCH_CONFIG.controls.aiTransitionDuration + 0.05);
  assert.equal(state.teamStates.home, "counterpress", "home should counterpress when opponent has ball near defensive line");
  assert.equal(state.homeTeam.filter((unit) => unit.aiState === "press-ball").length, 1, "only one home player should press the ball");
  assert.equal(state.homeTeam.filter((unit) => unit.aiState === "cover-lane").length, 1, "one home player should provide defensive cover");
  const marker = state.homeTeam.find((unit) => unit.aiState === "mark-player");
  assert.ok(marker, "remaining defenders should mark specific opponents instead of only holding space");
  assert.ok(marker.aiTarget?.markedId, "marker should store the opponent assignment");
  const markerVelocity = ai.velocityFor(marker);
  assert.ok(
    markerVelocity.vx * (marker.aiTarget.x - marker.x) + markerVelocity.vy * (marker.aiTarget.y - marker.y) > 0,
    "marker should move toward the goal-side marking target",
  );
  const laneBlockState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  laneBlockState.pauseTimer = 0;
  laneBlockState.openingFlashTimer = 0;
  const laneBlockAI = new TeamAI(laneBlockState);
  const awayOwner = laneBlockState.awayTeam.find((unit) => !unit.isKeeper);
  const awayReceiver = laneBlockState.awayTeam.find((unit) => unit !== awayOwner && !unit.isKeeper);
  awayOwner.x = 0;
  awayOwner.y = 0;
  awayReceiver.x = -170;
  awayReceiver.y = 0;
  for (const teammate of laneBlockState.awayTeam) {
    if (![awayOwner, awayReceiver].includes(teammate)) {
      teammate.x = -260;
      teammate.y = 180;
    }
  }
  laneBlockState.possession.ownerId = awayOwner.id;
  laneBlockState.possession.side = "away";
  laneBlockState.ball.x = awayOwner.x;
  laneBlockState.ball.y = awayOwner.y;
  laneBlockAI.update(1 / 60);
  const laneBlocker = laneBlockState.homeTeam.find((unit) => unit.aiState === "block-lane");
  assert.ok(laneBlocker, "defending team should assign a pass-lane blocker");
  assert.ok(laneBlocker.aiTarget, "lane blocker should receive a lane target");
  assert.equal(laneBlockState.homeTeam.filter((unit) => unit.aiState === "press-ball").length, 1, "lane blocking should preserve one presser");
  assert.equal(laneBlockState.homeTeam.filter((unit) => unit.aiState === "cover-lane").length, 1, "lane blocking should preserve one cover defender");
  assert.ok(
    laneBlockState.homeTeam.some((unit) => unit.aiState === "mark-player"),
    "lane blocking should still leave defenders marking runners",
  );
  const laneBlockVelocity = laneBlockAI.velocityFor(laneBlocker);
  assert.ok(
    laneBlockVelocity.vx * (laneBlocker.aiTarget.x - laneBlocker.x) +
      laneBlockVelocity.vy * (laneBlocker.aiTarget.y - laneBlocker.y) >
      0,
    "lane blocker should move toward the assigned passing lane",
  );

  const possession = new PossessionRules(state);
  possession.setOwner(state.controlledPlayer);
  possession.update(1 / 60);
  assert.equal(state.possession.ownerId, state.controlledPlayer.id, "possession should attach to controlled player");
  assert.equal(state.ball.x, state.controlledPlayer.x + state.controlledPlayer.facing * 30, "owned ball should sit in dribble lane");
  assert.equal(state.ball.controlState, "controlled", "owned still ball should expose controlled state");
  const controlledDistance = Math.abs(state.ball.x - state.controlledPlayer.x);
  state.controlledPlayer.vx = 360;
  possession.update(1 / 60);
  assert.equal(state.ball.controlState, "sprint-dribble", "fast owner movement should expose sprint dribble state");
  assert.ok(
    Math.abs(state.ball.x - state.controlledPlayer.x) > controlledDistance,
    "sprint dribble should carry the ball farther ahead than close control",
  );
  assert.ok(state.ball.touchQuality > 0.95, "elite dribbler should keep high touch quality while sprinting");
  state.controlledPlayer.vx = 0;
  possession.clear(0);
  assert.equal(state.ball.controlState, "loose", "clearing possession should mark ball loose");
  state.ball.x = state.controlledPlayer.x + 42;
  state.ball.y = state.controlledPlayer.y;
  possession.update(1 / 60);
  assert.equal(
    state.possession.ownerId,
    state.controlledPlayer.id,
    "controlled player should collect loose balls with a forgiving first-touch radius",
  );
  assert.equal(state.ball.controlState, "controlled", "first touch should restore controlled ball state");
  const heavyTouchState = new MatchState(
    { id: "heavy-touch", name: "Heavy Touch", position: "ST", grade: 45, speed: 3, shot: 3, dribble: 2, defense: 2 },
    { unlockedPlayers: [], wins: 0 },
  );
  const heavyTouchPossession = new PossessionRules(heavyTouchState);
  heavyTouchState.controlledPlayer.x = 0;
  heavyTouchState.controlledPlayer.y = 0;
  heavyTouchState.controlledPlayer.facing = 1;
  heavyTouchState.ball.x = 0;
  heavyTouchState.ball.y = 0;
  heavyTouchState.ball.vx = 900;
  heavyTouchState.ball.vy = 0;
  heavyTouchPossession.update(1 / 60);
  assert.equal(heavyTouchState.possession.ownerId, null, "poor body shape against a fast ball should not become perfect control");
  assert.equal(heavyTouchState.ball.controlState, "loose", "bad first touch should keep the ball loose");
  assert.ok(heavyTouchState.possession.looseTimer > 0, "bad first touch should create a brief loose-ball window");
  assert.ok(
    heavyTouchState.ball.touchQuality < MATCH_CONFIG.controls.firstTouchBadThreshold,
    "heavy touch should store low touch quality",
  );

  const receiverTouchState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const receiverTouchPossession = new PossessionRules(receiverTouchState);
  const intendedReceiver = receiverTouchState.homeTeam.find((unit) => unit !== receiverTouchState.controlledPlayer && !unit.isKeeper);
  intendedReceiver.x = 0;
  intendedReceiver.y = 0;
  intendedReceiver.facing = 1;
  receiverTouchState.ball.x = 0;
  receiverTouchState.ball.y = 0;
  receiverTouchState.ball.vx = 900;
  receiverTouchState.ball.vy = 0;
  receiverTouchState.possession.intendedReceiverId = intendedReceiver.id;
  receiverTouchState.possession.lastOwnerId = receiverTouchState.controlledPlayer.id;
  receiverTouchPossession.update(1 / 60);
  assert.equal(receiverTouchState.possession.ownerId, intendedReceiver.id, "intended receiver should still claim the pass window");
  assert.equal(receiverTouchState.ball.controlState, "controlled", "intended receiver should bring the pass under control");

  const lowControlState = new MatchState(
    { id: "low-control", name: "Low Control", position: "ST", grade: 45, speed: 8, shot: 4, dribble: 3, defense: 2 },
    { unlockedPlayers: [], wins: 0 },
  );
  const lowControlPossession = new PossessionRules(lowControlState);
  lowControlPossession.setOwner(lowControlState.controlledPlayer);
  lowControlState.controlledPlayer.vx = 360;
  lowControlPossession.update(1 / 60);
  assert.equal(lowControlState.ball.controlState, "sprint-dribble", "low control sprint should still be sprint dribble");
  assert.ok(
    Math.abs(lowControlState.ball.x - lowControlState.controlledPlayer.x) > 48,
    "low-control sprint dribble should push the ball farther ahead",
  );
  assert.ok(lowControlState.ball.touchQuality < 0.8, "low-control sprint dribble should lower touch quality");

  const passTarget = findBestPasserTarget(state, state.controlledPlayer);
  assert.ok(passTarget, "passing model should find a teammate");
  assert.equal(passTarget.side, state.controlledPlayer.side, "passing target should be a teammate");
  const laneState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const lanePasser = laneState.controlledPlayer;
  lanePasser.x = 0;
  lanePasser.y = 0;
  const blockedReceiver = laneState.homeTeam.find((unit) => unit !== lanePasser && !unit.isKeeper);
  const openReceiver = laneState.homeTeam.find((unit) => unit !== lanePasser && !unit.isKeeper && unit !== blockedReceiver);
  blockedReceiver.x = 150;
  blockedReceiver.y = 0;
  openReceiver.x = 120;
  openReceiver.y = 85;
  for (const teammate of laneState.homeTeam) {
    if (![lanePasser, blockedReceiver, openReceiver].includes(teammate)) {
      teammate.x = -220;
      teammate.y = 180;
    }
  }
  const laneDefender = laneState.awayTeam.find((unit) => !unit.isKeeper);
  laneDefender.x = 75;
  laneDefender.y = 0;
  assert.equal(distanceToPassLane(lanePasser, blockedReceiver, laneDefender), 0, "defender should sit on blocked pass lane");
  assert.ok(scoreLaneBlocked(lanePasser, blockedReceiver, laneState.awayTeam) > 0.9, "blocked lane should score as pressured");
  assert.equal(findBestPasserTarget(laneState, lanePasser), openReceiver, "passing model should prefer open lane over blocked lane");
  passTarget.vx = 180;
  passTarget.vy = 30;
  const ledPass = leadPassTarget(state.controlledPlayer, passTarget);
  assert.ok(ledPass.x > passTarget.x, "home pass lead should aim ahead of a moving teammate");
  assert.ok(ledPass.y > passTarget.y, "pass lead should account for receiver vertical movement");
  state.possession.passTarget = { x: passTarget.x + 70, y: passTarget.y + 20 };
  state.possession.intendedReceiverId = passTarget.id;
  ai.update(1 / 60);
  assert.equal(passTarget.aiState, "receive", "intended pass receiver should switch to receive state");
  const receiveVelocity = ai.velocityFor(passTarget);
  const receiveDx = state.possession.passTarget.x - passTarget.x;
  const receiveDy = state.possession.passTarget.y - passTarget.y;
  assert.ok(receiveVelocity.vx * receiveDx + receiveVelocity.vy * receiveDy > 0, "receiver should move toward assisted pass target");
  state.possession.intendedReceiverId = passTarget.id;
  state.possession.lastOwnerId = state.controlledPlayer.id;
  state.ball.x = passTarget.x + 30;
  state.ball.y = passTarget.y;
  possession.clear(0);
  state.possession.intendedReceiverId = passTarget.id;
  state.possession.lastOwnerId = state.controlledPlayer.id;
  possession.update();
  assert.equal(state.possession.ownerId, passTarget.id, "intended receiver should collect passes at receiver radius");
  assert.equal(state.stats.home.passesCompleted, 1, "intended receiver collection should count completed pass");
  assert.equal(state.stats.home.passes, 1, "passes alias should track completed passes");
  possession.clear(0.2);
  state.ball.x = state.controlledPlayer.x;
  state.ball.y = state.controlledPlayer.y;
  possession.update();
  assert.equal(state.possession.ownerId, null, "loose timer should prevent instant recapture");
  const looseTimerTouch = MatchGame.prototype.tryCollectControlledBall.call(
    {
      state,
      possessionRules: possession,
      syncBallToOwner() {},
      firstTouchQuality: MatchGame.prototype.firstTouchQuality,
    },
    MATCH_CONFIG.controls.controlledTouchRadius,
  );
  assert.equal(looseTimerTouch, true, "controlled overlap should collect the ball even during loose timer");
  assert.equal(state.possession.ownerId, state.controlledPlayer.id, "controlled player should not phase through loose ball");
  assert.equal(state.possession.looseTimer, 0, "controlled touch should clear loose timer");
  possession.clear(0);
  state.controlledPlayer.previousX = state.controlledPlayer.x - 70;
  state.controlledPlayer.previousY = state.controlledPlayer.y;
  state.controlledPlayer.x += 70;
  state.ball.x = state.controlledPlayer.x - 35;
  state.ball.y = state.controlledPlayer.y;
  const sweptLooseTouch = MatchGame.prototype.tryCollectControlledBall.call(
    {
      state,
      possessionRules: possession,
      syncBallToOwner() {},
      firstTouchQuality: MatchGame.prototype.firstTouchQuality,
    },
    MATCH_CONFIG.controls.controlledTouchRadius,
  );
  assert.equal(sweptLooseTouch, true, "controlled player should collect a loose ball crossed between frames");
  assert.equal(state.possession.ownerId, state.controlledPlayer.id, "swept contact should prevent phasing through ball");
  possession.setOwner(state.controlledPlayer);

  const teammateTouchState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const teammateTouchPossession = new PossessionRules(teammateTouchState);
  const teammateOwner = teammateTouchState.homeTeam.find((unit) => unit !== teammateTouchState.controlledPlayer && !unit.isKeeper);
  teammateTouchPossession.setOwner(teammateOwner);
  teammateTouchState.ball.x = teammateTouchState.controlledPlayer.x + 18;
  teammateTouchState.ball.y = teammateTouchState.controlledPlayer.y;
  teammateTouchState.controlledPlayer.previousX = teammateTouchState.controlledPlayer.x - 50;
  const teammateTakeover = MatchGame.prototype.tryControlledCarriedBallContact.call(
    {
      state: teammateTouchState,
      possessionRules: teammateTouchPossession,
      syncBallToOwner() {},
      firstTouchQuality: MatchGame.prototype.firstTouchQuality,
    },
    { axis: { x: 1, y: 0, moving: true } },
  );
  assert.equal(teammateTakeover, true, "controlled player should take over a teammate-carried visible ball");
  assert.equal(
    teammateTouchState.possession.ownerId,
    teammateTouchState.controlledPlayer.id,
    "teammate takeover should prevent running through the carried ball",
  );

  const bodyBumpState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const bumpA = bodyBumpState.homeTeam.find((unit) => !unit.isKeeper);
  const bumpB = bodyBumpState.awayTeam.find((unit) => !unit.isKeeper);
  bumpA.x = 12;
  bumpA.y = -8;
  bumpB.x = 12;
  bumpB.y = -8;
  const correctedBodies = [];
  const bumpGame = {
    state: bodyBumpState,
    playerBodies: new Map(
      bodyBumpState.players.map((unit) => [
        unit.id,
        {
          setPosition(x, y) {
            correctedBodies.push({ id: unit.id, x, y });
          },
        },
      ]),
    ),
  };
  MatchGame.prototype.resolvePlayerBodyCollisions.call(bumpGame);
  const bumpDistance = Math.hypot(bumpA.x - bumpB.x, bumpA.y - bumpB.y);
  assert.ok(
    bumpDistance > MATCH_CONFIG.physics.playerBodySeparationRadiusPx * 0.7,
    "overlapping players should be pushed apart by body separation",
  );
  assert.ok(correctedBodies.length >= 2, "body separation should sync corrected player bodies back to physics");

  const defender = state.awayTeam.find((unit) => !unit.isKeeper);
  defender.x = state.controlledPlayer.x + 8;
  defender.y = state.controlledPlayer.y;
  const tackle = new FoulsAndTackles(state, possession);
  const tackleResult = tackle.tryTackle(defender, { x: -1, y: 0 });
  assert.ok(["steal", "loose", "miss"].includes(tackleResult), "tackle should produce known outcome");
  assert.ok(defender.tackleCooldown > 0, "tackle should set cooldown");
  assert.equal(defender.action, "tackle", "tackle should expose animation action");
  assert.ok(defender.actionTimer > 0, "tackle should hold animation action");
  assert.equal(defender.lastTackle.inCone, true, "aimed tackle should record in-cone contact");
  assert.equal(state.stats.away.tackleAttempts, 1, "tackle should count an attempt");
  assert.equal(state.stats.away.tacklesWon, 1, "successful tackle contact should count tackles won");
  assert.equal(state.stats.away.tackles, 1, "tackles alias should track tackles won");
  const tackleMeta = tackleFeedbackMeta(defender);
  assert.ok(tackleMeta, "successful tackle should expose directional action feedback");
  assert.equal(tackleMeta.success, true, "successful tackle feedback should render as positive contact");
  assert.ok(tackleMeta.aim.x < 0, "successful tackle feedback should aim toward the owner");
  assert.equal(tackleMeta.range, MATCH_CONFIG.controls.tackleRange, "tackle feedback range should match tackle rules");

  possession.setOwner(state.controlledPlayer);
  defender.tackleCooldown = 0;
  defender.x = state.controlledPlayer.x + 80;
  defender.y = state.controlledPlayer.y;
  const missedTackleResult = tackle.tryTackle(defender, { x: -1, y: 0 });
  assert.equal(missedTackleResult, "miss", "out-of-range tackle should miss");
  assert.equal(state.stats.away.tackleAttempts, 2, "missed tackle should still count an attempt");
  assert.equal(state.stats.away.tacklesWon, 1, "missed tackle should not count as won");
  assert.equal(state.stats.away.tackles, 1, "tackles alias should not increase on miss");
  assert.equal(defender.action, "stumble", "missed tackle should trigger stumble recovery");
  assert.ok(defender.recoveryTimer > 0, "missed tackle should start recovery timer");

  possession.setOwner(state.controlledPlayer);
  defender.tackleCooldown = 0;
  defender.x = state.controlledPlayer.x + 8;
  defender.y = state.controlledPlayer.y;
  const wrongWayTackleResult = tackle.tryTackle(defender, { x: 1, y: 0 });
  assert.equal(wrongWayTackleResult, "miss", "close tackle aimed away from the owner should miss");
  assert.equal(defender.lastTackle.inCone, false, "wrong-way tackle should record out-of-cone contact");
  assert.ok(
    defender.recoveryTimer >= MATCH_CONFIG.controls.badTackleRecoveryDuration,
    "badly aimed tackle should use longer recovery",
  );
  const missedTackleMeta = tackleFeedbackMeta(defender);
  assert.ok(missedTackleMeta, "missed tackle recovery should still expose action feedback");
  assert.equal(missedTackleMeta.success, false, "missed tackle feedback should render as a miss");
  assert.ok(missedTackleMeta.aim.x > 0, "missed tackle feedback should preserve wrong-way aim");
  assert.ok(missedTackleMeta.alpha > 0, "missed tackle feedback should fade from recovery timer");

  const shieldState = new MatchState(
    { id: "shield-owner", name: "Shield Owner", position: "ST", grade: 70, speed: 6, shot: 6, dribble: 9, defense: 3 },
    { unlockedPlayers: [], wins: 0 },
  );
  const shieldPossession = new PossessionRules(shieldState);
  const shieldOwner = shieldState.controlledPlayer;
  const shieldDefender = shieldState.awayTeam.find((unit) => !unit.isKeeper);
  const shieldTackle = new FoulsAndTackles(shieldState, shieldPossession);
  shieldOwner.facing = 1;
  shieldOwner.x = 0;
  shieldOwner.y = 0;
  shieldOwner.dribble = 10;
  shieldDefender.defense = 5;
  shieldDefender.x = shieldOwner.x - 8;
  shieldDefender.y = shieldOwner.y;
  shieldPossession.setOwner(shieldOwner);
  const shieldedTackleResult = shieldTackle.tryTackle(shieldDefender, { x: 1, y: 0 });
  assert.equal(shieldedTackleResult, "shielded", "back-side tackle should be resisted by shielding");
  assert.equal(shieldState.stats.away.tackleAttempts, 1, "shielded tackle should count as an attempt");
  assert.equal(shieldState.stats.away.tacklesWon, 0, "shielded tackle should not count as won");
  assert.equal(shieldState.possession.ownerId, shieldOwner.id, "shielded tackle should preserve owner possession");
  assert.equal(shieldDefender.action, "stumble", "shielded tackle should make defender recover");

  shieldDefender.tackleCooldown = 0;
  shieldDefender.x = shieldOwner.x + 8;
  shieldPossession.setOwner(shieldOwner);
  const exposedChance = shieldTackle.tackleChance(shieldOwner, shieldDefender, 8);
  const shieldedChance = shieldTackle.tackleChance(shieldOwner, { ...shieldDefender, x: shieldOwner.x - 8 }, 8);
  assert.ok(exposedChance.chance > shieldedChance.chance, "front-side tackles should be easier than shielded tackles");

  const contestState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const contestPossession = new PossessionRules(contestState);
  const opponentOwner = contestState.awayTeam.find((unit) => !unit.isKeeper);
  contestPossession.setOwner(opponentOwner);
  contestState.controlledPlayer.x = opponentOwner.x + opponentOwner.facing * MATCH_CONFIG.controls.dribbleDistance - 8;
  contestState.controlledPlayer.y = opponentOwner.y;
  contestState.controlledPlayer.vx = 260;
  contestState.controlledPlayer.vy = 0;
  let contestKick = null;
  const contested = MatchGame.prototype.tryShoulderContest.call(
    {
      state: contestState,
      possessionRules: contestPossession,
      physics: { setBodyPosition() {} },
      ballBody: {
        body: {},
        kick(vx, vy) {
          contestKick = { vx, vy };
        },
      },
      syncBallToOwner: MatchGame.prototype.syncBallToOwner,
    },
    { axis: { x: 1, y: 0, moving: true } },
  );
  assert.equal(contested, true, "controlled player should be able to bump an opponent-carried ball loose");
  assert.equal(contestState.possession.ownerId, null, "shoulder contest should clear opponent possession");
  assert.ok(contestState.possession.looseTimer > 0, "shoulder contest should create a short loose-ball window");
  assert.ok(contestKick.vx > 0, "shoulder contest should nudge the ball instead of phasing through it");
  assert.equal(contestState.ball.controlState, "loose", "shoulder contest should mark the ball loose");
  assert.equal(contestState.ball.touchQuality < 1, true, "shoulder contest should lower touch quality");

  const staleContestState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const staleContestPossession = new PossessionRules(staleContestState);
  const staleOpponentOwner = staleContestState.awayTeam.find((unit) => !unit.isKeeper);
  staleContestPossession.setOwner(staleOpponentOwner);
  staleOpponentOwner.x += 90;
  staleOpponentOwner.y += 20;
  staleContestState.ball.x = -480;
  staleContestState.ball.y = -260;
  staleContestState.controlledPlayer.x = staleOpponentOwner.x + staleOpponentOwner.facing * MATCH_CONFIG.controls.dribbleDistance - 7;
  staleContestState.controlledPlayer.y = staleOpponentOwner.y;
  let staleContestKick = null;
  const staleContested = MatchGame.prototype.tryShoulderContest.call(
    {
      state: staleContestState,
      possessionRules: staleContestPossession,
      physics: { setBodyPosition() {} },
      ballBody: {
        body: {},
        kick(vx, vy) {
          staleContestKick = { vx, vy };
        },
      },
      syncBallToOwner: MatchGame.prototype.syncBallToOwner,
    },
    { axis: { x: 1, y: 0, moving: true } },
  );
  assert.equal(staleContested, true, "controlled player should contest the visible carried ball even if ball state was stale");
  assert.equal(staleContestState.possession.ownerId, null, "stale carried-ball contest should clear opponent possession");
  assert.ok(staleContestKick, "stale carried-ball contest should kick the physics ball");

  const carriedContactState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const carriedContactPossession = new PossessionRules(carriedContactState);
  const carriedOpponent = carriedContactState.awayTeam.find((unit) => !unit.isKeeper);
  carriedContactPossession.setOwner(carriedOpponent);
  carriedContactState.ball.x = carriedContactState.controlledPlayer.x + 20;
  carriedContactState.ball.y = carriedContactState.controlledPlayer.y;
  carriedContactState.controlledPlayer.previousX = carriedContactState.controlledPlayer.x - 55;
  carriedContactState.controlledPlayer.vx = 280;
  let carriedContactKick = null;
  const carriedContact = MatchGame.prototype.tryControlledCarriedBallContact.call(
    {
      state: carriedContactState,
      possessionRules: carriedContactPossession,
      physics: { setBodyPosition() {} },
      ballBody: {
        body: {},
        kick(vx, vy) {
          carriedContactKick = { vx, vy };
        },
      },
    },
    { axis: { x: 1, y: 0, moving: true } },
  );
  assert.equal(carriedContact, true, "controlled player should affect an opponent-carried visible ball on contact");
  assert.equal(carriedContactState.possession.ownerId, null, "opponent carried contact should knock the ball loose");
  assert.ok(carriedContactKick?.vx > 0, "opponent carried contact should kick the ball instead of phasing through it");

  contestState.possession.side = "home";
  MatchGame.prototype.updatePossessionStats.call({ state: contestState }, 1.5);
  assert.equal(contestState.stats.home.possessionTime, 1.5, "active engine should track home possession time");
  contestState.possession.ownerId = null;
  contestState.ball.controlTimer = 0;
  MatchGame.prototype.updateBallTravelState.call({ state: contestState }, 0.4);
  assert.equal(contestState.ball.controlTimer, 0.4, "loose/travel ball timer should advance for feedback fade");

  const kickState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const kickPossession = new PossessionRules(kickState);
  const kickBody = { vx: 0, vy: 0 };
  const audioEvents = [];
  const fakeGame = {
    state: kickState,
    possessionRules: kickPossession,
    audio: {
      play(name, volume) {
        audioEvents.push({ name, volume });
      },
    },
    physics: { setBodyPosition() {} },
    ballBody: {
      body: {},
      kick(vx, vy) {
        kickBody.vx = vx;
        kickBody.vy = vy;
      },
    },
  };
  kickPossession.setOwner(kickState.controlledPlayer);
  const movingReceiver = kickState.homeTeam.find((unit) => unit !== kickState.controlledPlayer && !unit.isKeeper);
  movingReceiver.vx = 160;
  movingReceiver.vy = -40;
  const movingReceiverLead = leadPassTarget(kickState.controlledPlayer, movingReceiver);
  MatchGame.prototype.kickBallToward.call(
    fakeGame,
    kickState.controlledPlayer,
    movingReceiverLead,
    500,
    "pass",
    movingReceiver,
  );
  assert.equal(kickState.ball.controlState, "pass-travel", "pass should expose pass travel ball state");
  assert.equal(kickState.possession.intendedReceiverId, movingReceiver.id, "pass should preserve intended receiver");
  assert.deepEqual(kickState.possession.passTarget, movingReceiverLead, "pass should store the assisted lead target");
  assert.ok(kickBody.vx > 0, "pass should kick the physics ball");
  assert.notEqual(kickState.ball.spin, 0, "pass should add visible ball spin for travel feedback");
  const passTravelMeta = ballTravelMeta(kickState.ball);
  assert.equal(passTravelMeta.trailActive, true, "fast pass should expose active ball trail feedback");
  assert.equal(passTravelMeta.maxTrailPoints, 6, "pass trail should stay short and readable");
  assert.equal(passTravelMeta.color, "#38bdf8", "pass trail should use pass feedback color");
  assert.equal(kickState.stats.home.passAttempts, 1, "pass kick should count a pass attempt");
  assert.equal(kickState.stats.home.passesCompleted, 0, "pass attempt should not count completion until receiver collects");
  assert.equal(audioEvents.at(-1).name, "pass", "pass should trigger pass audio feedback");
  kickPossession.setOwner(kickState.controlledPlayer);
  const aimedShot = MatchGame.prototype.createShotPlan.call(fakeGame, kickState.controlledPlayer, {
    x: 0,
    y: -1,
    moving: true,
  });
  assert.ok(aimedShot.target.y < 0, "up input should aim shot toward the upper goal area");
  assert.ok(aimedShot.power > 760, "elite shooter should generate above-base shot power");
  assert.ok(aimedShot.quality > 0.85, "elite balanced shot should have high quality");
  MatchGame.prototype.kickBallToward.call(
    fakeGame,
    kickState.controlledPlayer,
    aimedShot.target,
    aimedShot.power,
    "shot",
    null,
    aimedShot,
  );
  assert.equal(kickState.ball.controlState, "shot-travel", "shot should expose shot travel ball state");
  assert.equal(kickState.cameraPunchTimer > 0, true, "shot should trigger camera punch timer");
  assert.equal(kickState.cameraPunchZoom > 0, true, "shot should request camera punch zoom");
  assert.deepEqual(kickState.ball.shotTarget, aimedShot.target, "shot should store the computed shot target");
  assert.equal(kickState.ball.shotQuality, aimedShot.quality, "shot should store computed shot quality");
  assert.equal(kickState.ball.spin, aimedShot.quality, "shot spin should scale with shot quality");
  const shotTravelMeta = ballTravelMeta(kickState.ball);
  assert.equal(shotTravelMeta.trailActive, true, "shot should expose active ball trail feedback");
  assert.equal(shotTravelMeta.maxTrailPoints, 9, "shot trail should be longer than pass trail");
  assert.ok(shotTravelMeta.spinStep > passTravelMeta.spinStep, "shot spin should rotate the rendered ball faster than pass spin");
  assert.equal(audioEvents.at(-1).name, "kick", "shot should trigger kick audio feedback");
  const curvedBody = { vx: kickState.ball.vx, vy: kickState.ball.vy };
  const curved = MatchGame.prototype.applyShotCurve.call(
    {
      state: kickState,
      ballBody: {
        kick(vx, vy) {
          curvedBody.vx = vx;
          curvedBody.vy = vy;
        },
      },
    },
    1,
  );
  assert.equal(curved, true, "high-quality shot should apply small spin curve");
  assert.notEqual(curvedBody.vy, kickBody.vy, "shot curve should adjust perpendicular velocity");

  const lowShotState = new MatchState(
    { id: "wild-shot", name: "Wild Shot", position: "ST", grade: 45, speed: 8, shot: 3, dribble: 3, defense: 2 },
    { unlockedPlayers: [], wins: 0 },
  );
  lowShotState.controlledPlayer.vx = 390;
  lowShotState.ball.touchQuality = 0.55;
  const lowShot = MatchGame.prototype.createShotPlan.call({ state: lowShotState }, lowShotState.controlledPlayer, {
    x: 0,
    y: 0,
    moving: false,
  });
  assert.ok(lowShot.quality < aimedShot.quality, "low-skill off-balance shot should have lower quality");
  assert.ok(lowShot.power < aimedShot.power, "low-skill off-balance shot should generate less power");
  lowShotState.ball.controlState = "shot-travel";
  lowShotState.ball.vx = 600;
  lowShotState.ball.vy = 0;
  lowShotState.ball.spin = 0.6;
  lowShotState.ball.shotQuality = 0.55;
  const lowCurve = MatchGame.prototype.applyShotCurve.call({ state: lowShotState, ballBody: { kick() {} } }, 1);
  assert.equal(lowCurve, false, "low-quality shot should not get assisted curve");
  assert.equal(
    ballTravelMeta({ controlState: "controlled", vx: 0, vy: 0, spin: 0 }).controlled,
    true,
    "controlled ball should expose a possession ring without trail",
  );
  assert.equal(
    ballTravelMeta({ controlState: "loose", vx: 400, vy: 0, spin: 0 }).trailActive,
    false,
    "loose ball should not show pass/shot trail styling",
  );

  const animationUnit = { action: "shoot", actionTimer: 0.2, tackleCooldown: 0, recoveryTimer: 0 };
  const animation = new AnimationStateMachine(animationUnit);
  assert.equal(animation.update(false, false, 0), "shoot", "action timer should preserve shot animation state");
  animationUnit.actionTimer = 0;
  animationUnit.recoveryTimer = 0.2;
  assert.equal(animation.update(true, false, 120), "stumble", "recovery timer should drive stumble animation");

  const awayKeeper = state.awayTeam.find((unit) => unit.isKeeper);
  state.ball.x = awayKeeper.x + 2;
  state.ball.y = awayKeeper.y + 2;
  state.ball.vx = 120;
  state.ball.vy = 0;
  state.possession.side = "home";
  new KeeperRules(state).update();
  assert.equal(awayKeeper.action, "save", "keeper should react to nearby opposition ball");
  assert.equal(state.ball.controlState, "keeper-held", "keeper should catch controllable balls");
  assert.equal(state.stats.away.saves, 1, "keeper save should increment save stats");
  assert.equal(state.possession.ownerId, awayKeeper.id, "keeper catch should become keeper possession");
  assert.equal(awayKeeper.hasPossession, true, "keeper catch should mark keeper possession");
  const caughtX = state.ball.x;
  awayKeeper.x += 12;
  possession.update(1 / 60);
  assert.ok(state.ball.x > caughtX, "keeper-held ball should follow the keeper");
  new KeeperRules(state).update(MATCH_CONFIG.controls.keeperHoldDuration + 0.01);
  assert.equal(state.ball.controlState, "save-rebound", "keeper should roll the ball out after holding");
  assert.equal(state.possession.ownerId, null, "keeper rollout should clear possession");
  assert.ok(state.possession.looseTimer > 0, "keeper rollout should create a loose-ball window");

  const fastSaveState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const fastAwayKeeper = fastSaveState.awayTeam.find((unit) => unit.isKeeper);
  fastSaveState.ball.x = fastAwayKeeper.x + 2;
  fastSaveState.ball.y = fastAwayKeeper.y + 2;
  fastSaveState.ball.vx = -MATCH_CONFIG.controls.keeperCatchSpeed - 80;
  fastSaveState.ball.vy = 0;
  fastSaveState.possession.side = "home";
  new KeeperRules(fastSaveState).update();
  assert.equal(fastSaveState.ball.controlState, "save-rebound", "hard shots should be parried instead of caught");
  assert.equal(fastSaveState.possession.ownerId, null, "parry should not give keeper possession");

  let ended = false;
  const rules = new MatchRules(state, {
    duration: 0.01,
    onEnd(result) {
      ended = true;
      assert.equal(typeof result.won, "boolean", "end result should include won boolean");
      assert.equal(result.stats.away.saves, state.stats.away.saves, "end result should include match save stats");
      assert.equal(result.stats.home.possessionTime, state.stats.home.possessionTime, "end result should include possession stats");
    },
  });
  rules.update(0.02);
  assert.equal(ended, true, "match rules should finish after duration");
  const presentationState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const presentationRules = new MatchRules(presentationState, { duration: 120, onEnd() {} });
  const openingBefore = presentationState.openingFlashTimer;
  presentationRules.update(0.5);
  assert.ok(
    presentationState.openingFlashTimer < openingBefore,
    "match rules should count down opening lineup presentation",
  );

  const scoreState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const scoreRules = new MatchRules(scoreState, { duration: 120, onEnd() {} });
  scoreState.time = 15;
  scoreState.ball.x = 700;
  scoreState.ball.y = 0;
  scoreRules.update(1 / 60);
  assert.equal(scoreState.score.home, 1, "ball crossing away goal should score for home");
  assert.equal(scoreState.time > 0, true, "kickoff reset should not reset match clock");
  assert.equal(scoreState.pauseTimer > 0, true, "kickoff reset should pause play");
  assert.equal(scoreState.goalFlash > 0, true, "goal should trigger goal flash");
  assert.equal(scoreState.cameraPunchTimer > 0, true, "goal should trigger camera punch timer");
  assert.equal(scoreState.cameraPunchZoom > kickState.cameraPunchZoom, true, "goal punch should be stronger than shot punch");
  assert.equal(scoreState.ball.x, 0, "kickoff reset should recenter ball");
  assert.equal(scoreState.possession.ownerId, null, "kickoff reset should clear possession");
  assert.equal(scoreState.ball.controlState, "loose", "kickoff reset should reset ball control state");
  const camera = new CameraController();
  camera.update(scoreState.controlledPlayer, scoreState.ball, 1 / 60, scoreState);
  assert.ok(camera.zoom > 1, "camera should zoom in while punch timer is active");

  let maxGoalEnd = null;
  const maxGoalState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const maxGoalRules = new MatchRules(maxGoalState, {
    duration: 120,
    maxGoals: 3,
    onEnd(result) {
      maxGoalEnd = result;
    },
  });
  maxGoalState.score.home = 2;
  maxGoalState.ball.x = 700;
  maxGoalState.ball.y = 0;
  maxGoalRules.update(1 / 60);
  assert.equal(maxGoalState.finished, true, "match should end at max goals");
  assert.equal(maxGoalEnd.won, true, "home reaching max goals should win");

  const physics = await new PhysicsWorld().init();
  assert.equal(physics.postBodies.length, 4, "Rapier world should include four goal post bodies");
  assert.equal(physics.goalSensors.length, 2, "Rapier world should include two goal sensors");
  const postState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  postState.pauseTimer = 0;
  postState.ball.x = MATCH_CONFIG.pitch.width / 2;
  postState.ball.y = MATCH_CONFIG.pitch.goalWidth / 2;
  postState.ball.vx = 240;
  postState.ball.vy = 0;
  const postAudio = [];
  const postHit = MatchGame.prototype.detectPostHit.call(
    {
      state: postState,
      physics: {
        postBodies: [{}],
        getBodyPixels() {
          return { x: MATCH_CONFIG.pitch.width / 2, y: MATCH_CONFIG.pitch.goalWidth / 2 };
        },
      },
      audio: {
        play(name, volume) {
          postAudio.push({ name, volume });
        },
      },
    },
    1 / 60,
  );
  assert.equal(postHit, true, "ball near a post at speed should trigger post-hit feedback");
  assert.equal(postAudio.at(-1).name, "post", "post hit should trigger post audio");
  assert.equal(postState.eventLog[0].label, "Off the post", "post hit should add match event");
  assert.ok(postState.postHitCooldown > 0, "post hit should start cooldown");
  const postRepeat = MatchGame.prototype.detectPostHit.call(
    {
      state: postState,
      physics: {
        postBodies: [{}],
        getBodyPixels() {
          return { x: MATCH_CONFIG.pitch.width / 2, y: MATCH_CONFIG.pitch.goalWidth / 2 };
        },
      },
      audio: { play() {} },
    },
    1 / 60,
  );
  assert.equal(postRepeat, false, "post-hit cooldown should prevent repeated feedback spam");
  const postEventState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  postEventState.ball.vx = 240;
  const postEventHit = MatchGame.prototype.detectPostHit.call(
    {
      state: postEventState,
      physics: {
        postBodies: [],
        collisionEvents: {
          hasPair(events, typeA, typeB) {
            return events.some((event) => event.a.type === typeA && event.b.type === typeB);
          },
        },
      },
      audio: { play() {} },
    },
    1 / 60,
    [{ a: { type: "ball" }, b: { type: "post" }, started: true }],
  );
  assert.equal(postEventHit, true, "post-hit feedback should accept Rapier ball-post collision events");
  const ball = physics.createBall(0, 0);
  ball.body.setLinvel({ x: 5, y: 0 }, true);
  physics.step(1 / 60);
  const ballPixels = physics.getBodyPixels(ball.body);
  assert.ok(ballPixels.x > 0, "Rapier ball should move after step");
  const wallPhysics = await new PhysicsWorld().init();
  const wallBall = wallPhysics.createBall(0, MATCH_CONFIG.pitch.height / 2 - 2);
  wallBall.body.setLinvel({ x: 0, y: 5 }, true);
  const wallEvents = [];
  for (let i = 0; i < 8; i += 1) wallEvents.push(...wallPhysics.step(1 / 60));
  assert.ok(wallEvents.some((event) => event.started), "Rapier collision events should be collected after contact");
  assert.ok(wallPhysics.collisionEvents.hasPair(wallEvents, "ball", "wall"), "collision metadata should identify ball-wall contact");

  const goalGapPhysics = await new PhysicsWorld().init();
  const goalGapBall = goalGapPhysics.createBall(612, 0);
  goalGapBall.body.setLinvel({ x: 9, y: 0 }, true);
  for (let i = 0; i < 30; i += 1) goalGapPhysics.step(1 / 60);
  const goalGapPixels = goalGapPhysics.getBodyPixels(goalGapBall.body);
  assert.ok(goalGapPixels.x > 620, "Rapier side wall should leave the goal mouth open");

  const sensorPhysics = await new PhysicsWorld().init();
  const sensorBall = sensorPhysics.createBall(633, 0);
  sensorPhysics.step(1 / 60);
  assert.equal(sensorPhysics.goalForCollider(sensorBall.collider), "home", "right goal sensor should score for home");

  const sensorScoreState = new MatchState(selectedPlayer, { unlockedPlayers, wins: 0 });
  const sensorRules = new MatchRules(sensorScoreState, {
    duration: 120,
    detectGoal: () => "home",
    onEnd() {},
  });
  sensorRules.update(1 / 60);
  assert.equal(sensorScoreState.score.home, 1, "match rules should score from goal sensor callback");

  console.log("match-engine smoke passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
