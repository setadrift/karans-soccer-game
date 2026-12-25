const fs = require("fs");
const path = require("path");
const assert = require("assert");

async function run() {
  const root = path.resolve(__dirname, "..");
  const { REQUIRED_ASSET_FILES } = await import("../src/match/assets/manifest.mjs");
  const { pitchAssetPlan } = await import("../src/match/render/PitchRenderer.mjs");
  const { radarUiAssetPlan } = await import("../src/match/render/RadarRenderer.mjs");
  const { actionUiAssetPlan } = await import("../src/match/render/ActionFeedback.mjs");
  const { MATCH_CONFIG } = await import("../src/match/MatchConfig.mjs");
  const credits = fs.readFileSync(path.join(root, "assets/ASSET_CREDITS.md"), "utf8");
  const playerManifest = JSON.parse(fs.readFileSync(path.join(root, "assets/sprites/player-base.json"), "utf8"));
  const keeperManifest = JSON.parse(fs.readFileSync(path.join(root, "assets/sprites/keeper-base.json"), "utf8"));

  assert.ok(credits.includes("No official kits"), "asset credits should document no official kits");
  assert.ok(credits.includes("No official player photos"), "asset credits should document no official photos");
  assert.ok(
    credits.includes("scripts/generate-local-assets.mjs"),
    "asset credits should document the local asset generator"
  );

  for (const file of REQUIRED_ASSET_FILES) {
    const fullPath = path.join(root, file);
    assert.ok(fs.existsSync(fullPath), `${file} should exist`);

    const bytes = fs.readFileSync(fullPath);
    assert.ok(bytes.length > 8, `${file} should not be empty`);

    if (file.endsWith(".png")) {
      assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${file} should be a PNG`);
    }

    if (file.endsWith(".wav")) {
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF", `${file} should use a RIFF header`);
      assert.equal(bytes.toString("ascii", 8, 12), "WAVE", `${file} should be WAV audio`);
    }

    if (file.endsWith(".ogg")) {
      assert.equal(bytes.toString("ascii", 0, 4), "OggS", `${file} should use an OGG container header`);
    }
  }

  for (const manifest of [playerManifest, keeperManifest]) {
    assert.equal(manifest.frameWidth, 64, "sprite manifest should declare frame width");
    assert.equal(manifest.frameHeight, 80, "sprite manifest should declare frame height");
    for (const state of ["idle", "run", "sprint", "dribble", "pass", "shoot", "tackle", "stumble"]) {
      assert.ok(manifest.states[state], `sprite manifest should include ${state}`);
      assert.ok(manifest.states[state].frames > 0, `${state} should declare frames`);
    }
    assert.ok(manifest.directionVariants.includes("left-flip"), "sprite manifest should include left flip variant");
  }

  assert.ok(keeperManifest.states.save, "keeper manifest should include save animation");
  const pitchPlan = pitchAssetPlan();
  assert.equal(pitchPlan.grass.src, "assets/pitch/grass-texture.png", "pitch renderer should use local grass texture");
  assert.equal(pitchPlan.lineOverlay.src, "assets/pitch/line-overlay.png", "pitch renderer should use local line overlay");
  assert.equal(pitchPlan.grass.width, MATCH_CONFIG.pitch.width, "grass texture should cover full pitch width");
  assert.equal(pitchPlan.grass.height, MATCH_CONFIG.pitch.height, "grass texture should cover full pitch height");
  assert.equal(pitchPlan.goals.length, 2, "pitch renderer should place two local goal assets");
  assert.ok(
    pitchPlan.goals.every((goal) => goal.src === "assets/pitch/goal.png"),
    "both goals should use the local goal asset",
  );
  const radarPlan = radarUiAssetPlan();
  assert.equal(radarPlan.src, "assets/ui/radar-icons.png", "radar renderer should use local radar icon asset");
  assert.ok(radarPlan.width <= 40 && radarPlan.height <= 24, "radar icon strip should stay compact");
  const actionPlan = actionUiAssetPlan();
  assert.equal(actionPlan.src, "assets/ui/action-icons.png", "action feedback should use local action icon asset");
  assert.ok(actionPlan.width <= 64 && actionPlan.height <= 24, "action icon strip should stay compact");

  console.log("asset-pipeline smoke passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
