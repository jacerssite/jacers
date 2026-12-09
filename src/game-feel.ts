// Game-feel helpers: camera smoothing, screen shake, and ship pose.
// Everything here is frame-rate independent: `frameScale` is 1 at 60 fps,
// 0.5 at 120 fps, 2 at 30 fps (the same unit the main loop uses).

/** Fraction of the remaining distance the camera closes per 60 fps frame. */
const CAMERA_FOLLOW = 0.22;

/**
 * Move the camera toward its target. Large jumps (portals, respawns, room
 * exits) snap instantly so the camera never sweeps across the whole level.
 */
export function stepCamera(current: number, target: number, frameScale: number, snapDistance: number) {
    if (!Number.isFinite(current) || Math.abs(target - current) > snapDistance) return target;
    const follow = 1 - Math.pow(1 - CAMERA_FOLLOW, Math.max(0, frameScale));
    const next = current + (target - current) * follow;
    return Math.abs(target - next) < 0.05 ? target : next;
}

export type ShakeState = { trauma: number; time: number };

export function createShake(): ShakeState {
    return { trauma: 0, time: 0 };
}

/** Add shake. `amount` is 0..1; trauma is capped so stacked hits stay readable. */
export function addShake(state: ShakeState, amount: number) {
    state.trauma = Math.min(1, state.trauma + Math.max(0, amount));
}

/**
 * Advance the shake and return the pixel offset to apply this frame.
 * Offset scales with trauma squared, so small bumps are subtle and big
 * impacts are punchy; trauma decays linearly over roughly half a second.
 */
export function stepShake(state: ShakeState, frameScale: number, maxOffset = 9) {
    if (state.trauma <= 0) return { x: 0, y: 0 };
    state.time += frameScale;
    const strength = state.trauma * state.trauma * maxOffset;
    const x = Math.sin(state.time * 2.9) * Math.cos(state.time * 1.3) * strength;
    const y = Math.cos(state.time * 3.7) * Math.sin(state.time * 0.9) * strength;
    state.trauma = Math.max(0, state.trauma - 0.035 * frameScale);
    return { x, y };
}

export type ShipPose = { tilt: number; squash: number };

export function createShipPose(): ShipPose {
    return { tilt: 0, squash: 0 };
}

/**
 * Ease the ship's lean toward its horizontal velocity and relax any
 * squash/stretch back to neutral. `squash` > 0 is a landing squash
 * (wide and short); < 0 is a jump stretch (narrow and tall).
 */
export function stepShipPose(pose: ShipPose, velocityX: number, frameScale: number) {
    const targetTilt = Math.max(-12, Math.min(12, velocityX * 2.4));
    const ease = 1 - Math.pow(1 - 0.25, Math.max(0, frameScale));
    pose.tilt += (targetTilt - pose.tilt) * ease;
    if (Math.abs(pose.tilt) < 0.01) pose.tilt = 0;
    const relax = Math.pow(0.8, Math.max(0, frameScale));
    pose.squash *= relax;
    if (Math.abs(pose.squash) < 0.005) pose.squash = 0;
}

/** Scale factors for the current squash, preserving roughly the ship's area. */
export function shipScale(pose: ShipPose) {
    return { x: 1 + pose.squash * 0.55, y: 1 - pose.squash * 0.6 };
}
