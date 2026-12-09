import { readFile } from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const source = await readFile(new URL("../src/game-feel.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const feel = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

test("the camera eases toward its target and settles exactly on it", () => {
    let camera = 0;
    camera = feel.stepCamera(camera, 100, 1, 1000);
    assert.ok(camera > 0 && camera < 100, "one frame should close part of the gap");
    for (let frame = 0; frame < 120; frame++) camera = feel.stepCamera(camera, 100, 1, 1000);
    assert.equal(camera, 100);
});

test("camera smoothing is frame-rate independent", () => {
    let at60 = 0;
    let at120 = 0;
    for (let frame = 0; frame < 10; frame++) at60 = feel.stepCamera(at60, 200, 1, 1000);
    for (let frame = 0; frame < 20; frame++) at120 = feel.stepCamera(at120, 200, 0.5, 1000);
    assert.ok(Math.abs(at60 - at120) < 0.5, `expected matching positions, got ${at60} and ${at120}`);
});

test("the camera snaps on large jumps instead of sweeping across the level", () => {
    assert.equal(feel.stepCamera(0, 5000, 1, 900), 5000);
    assert.equal(feel.stepCamera(Number.NaN, 40, 1, 900), 40);
});

test("screen shake decays to rest and stays bounded", () => {
    const shake = feel.createShake();
    assert.deepEqual(feel.stepShake(shake, 1), { x: 0, y: 0 });
    feel.addShake(shake, 0.8);
    feel.addShake(shake, 0.8);
    assert.equal(shake.trauma, 1, "stacked trauma is capped");
    let frames = 0;
    while (shake.trauma > 0 && frames < 200) {
        const offset = feel.stepShake(shake, 1, 9);
        assert.ok(Math.abs(offset.x) <= 9 && Math.abs(offset.y) <= 9);
        frames++;
    }
    assert.ok(frames < 60, "shake should finish within a second");
    assert.deepEqual(feel.stepShake(shake, 1), { x: 0, y: 0 });
});

test("the ship leans into movement, clamps its lean, and recovers from squash", () => {
    const pose = feel.createShipPose();
    for (let frame = 0; frame < 60; frame++) feel.stepShipPose(pose, 20, 1);
    assert.ok(pose.tilt > 11.9 && pose.tilt <= 12, "lean is clamped");
    for (let frame = 0; frame < 120; frame++) feel.stepShipPose(pose, 0, 1);
    assert.equal(pose.tilt, 0);
    pose.squash = 0.4;
    const squashed = feel.shipScale(pose);
    assert.ok(squashed.x > 1 && squashed.y < 1, "landing squash is wide and short");
    for (let frame = 0; frame < 60; frame++) feel.stepShipPose(pose, 0, 1);
    assert.deepEqual(feel.shipScale(pose), { x: 1, y: 1 });
});
