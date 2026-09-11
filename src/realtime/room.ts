/**
 * A co-op demolition room (DESIGN.md §8.2 — authoritative server simulation).
 *
 * One Rapier world per room, stepped server-side at a fixed 30Hz. Clients
 * send INPUTS only (throttle / steer / brake); the server drives each
 * player's kinematic dozer with the same movement constants as the solo
 * game, and real contact forces do the demolition. Snapshots go out at
 * ~12Hz carrying player poses and only the blocks that actually moved —
 * settled rubble costs nothing on the wire.
 */

import type RAPIER_API from "@dimforge/rapier3d-compat";
import { buildCoopLevel, type CoopLevelSpec } from "./levelgen.js";

// Movement constants — must match blaster-app useDrive (dozer feel)
const ACCEL = 24;
const MAXSPEED = 10.5;
const TURN = 1.5;
const SIM_DT = 1 / 30;
const SNAP_EVERY = 3; // snapshots every 3rd step ≈ 10Hz
const TARGET = 0.9;
const MAX_PLAYERS = 4;

export type PlayerInput = { th: number; st: number; br: boolean };

export type PlayerSlot = {
  id: number;
  handle: string;
  send: (msg: string) => void;
  input: PlayerInput;
  // sim state
  x: number;
  z: number;
  heading: number;
  speed: number;
  body?: RAPIER_API.RigidBody;
};

type Phase = "lobby" | "running" | "ended";

export class Room {
  code: string;
  district: string;
  level: number;
  players = new Map<number, PlayerSlot>();
  hostId = -1;
  phase: Phase = "lobby";
  spec: CoopLevelSpec | null = null;

  private RAPIER: typeof RAPIER_API;
  private world: RAPIER_API.World | null = null;
  private blockBodies: RAPIER_API.RigidBody[] = [];
  private clearedFlags: Uint8Array = new Uint8Array(0);
  private lastSent: Float32Array = new Float32Array(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private stepCount = 0;
  private timeLeft = 0;
  private elapsed = 0;
  private attempt = 0;
  private nextPlayerId = 1;
  private lastCleared = 0;

  constructor(code: string, district: string, rapier: typeof RAPIER_API) {
    this.code = code;
    this.district = district;
    this.RAPIER = rapier;
    const start = {
      yards: 1,
      "slab-fields": 4,
      stacks: 9,
      spires: 16,
      underworks: 26,
    }[district];
    this.level = start ?? 1;
  }

  get full() {
    return this.players.size >= MAX_PLAYERS;
  }
  get empty() {
    return this.players.size === 0;
  }

  addPlayer(handle: string, send: (msg: string) => void): PlayerSlot {
    const id = this.nextPlayerId++;
    const slot: PlayerSlot = {
      id,
      handle,
      send,
      input: { th: 0, st: 0, br: false },
      x: 0,
      z: 14,
      heading: Math.PI,
      speed: 0,
    };
    this.players.set(id, slot);
    if (this.hostId === -1) this.hostId = id;
    this.broadcastLobby();
    return slot;
  }

  removePlayer(id: number) {
    const p = this.players.get(id);
    if (p?.body && this.world) this.world.removeRigidBody(p.body);
    this.players.delete(id);
    if (this.hostId === id) {
      this.hostId = this.players.keys().next().value ?? -1;
    }
    if (this.empty) this.destroy();
    else this.broadcastLobby();
  }

  broadcast(msg: object) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) p.send(s);
  }

  broadcastLobby() {
    this.broadcast({
      t: "lobby",
      code: this.code,
      district: this.district,
      level: this.level,
      host: this.hostId,
      phase: this.phase,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        handle: p.handle,
      })),
    });
  }

  /** Host starts (or restarts) the run. */
  start(nextLevel: boolean) {
    if (this.phase === "running") return;
    if (nextLevel) this.level++;
    this.attempt++;
    this.buildWorld();
    this.phase = "running";
    this.broadcast({ t: "go", spec: this.spec, level: this.level });
    this.stepCount = 0;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.step(), SIM_DT * 1000);
  }

  private buildWorld() {
    this.teardownWorld();
    const spec = buildCoopLevel(this.level, this.district, this.attempt);
    this.spec = spec;
    const R = this.RAPIER;
    const world = new R.World({ x: 0, y: -30, z: 0 });
    world.timestep = SIM_DT;
    this.world = world;

    // ground
    const g = (spec.arena + 75);
    world.createCollider(
      R.ColliderDesc.cuboid(g, 0.5, g).setTranslation(0, -0.5, 0).setFriction(0.9)
    );

    // blocks
    this.blockBodies = spec.blocks.map((b) => {
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(b.p[0], b.p[1], b.p[2])
          .setLinearDamping(0.16)
          .setAngularDamping(0.28)
      );
      world.createCollider(
        R.ColliderDesc.cuboid(b.h[0], b.h[1], b.h[2])
          .setFriction(0.75)
          .setRestitution(0.04),
        body
      );
      return body;
    });
    this.clearedFlags = new Uint8Array(spec.blocks.length);
    this.lastSent = new Float32Array(spec.blocks.length * 3).fill(1e9);

    // players spawn in a row at the site edge
    let i = 0;
    for (const p of this.players.values()) {
      p.x = (i - (this.players.size - 1) / 2) * 4;
      p.z = spec.arena - 5;
      p.heading = Math.PI;
      p.speed = 0;
      p.body = world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, 0, p.z)
      );
      // chassis + blade (same footprint as the solo dozer)
      world.createCollider(
        R.ColliderDesc.cuboid(0.95, 0.62, 1.5).setTranslation(0, 0.75, -0.1),
        p.body
      );
      world.createCollider(
        R.ColliderDesc.cuboid(1.34, 0.55, 0.16).setTranslation(0, 0.62, 1.95),
        p.body
      );
      i++;
    }

    this.timeLeft = spec.timeLimit;
    this.elapsed = 0;
  }

  private teardownWorld() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.blockBodies = [];
  }

  private step() {
    const world = this.world;
    const spec = this.spec;
    if (!world || !spec || this.phase !== "running") return;

    // drive every player from their latest input (same math as solo)
    for (const p of this.players.values()) {
      let s = p.speed + p.input.th * ACCEL * SIM_DT;
      if (p.input.br) s *= 0.85;
      s *= 0.955;
      s = Math.max(-MAXSPEED * 0.55, Math.min(MAXSPEED, s));
      if (p.input.th === 0 && Math.abs(s) < 0.05) s = 0;
      p.speed = s;
      p.heading +=
        p.input.st * TURN * SIM_DT * (0.45 + Math.min(1, Math.abs(s) / 3) * 0.85);
      const fx = Math.sin(p.heading);
      const fz = Math.cos(p.heading);
      p.x = Math.max(-spec.arena, Math.min(spec.arena, p.x + fx * s * SIM_DT));
      p.z = Math.max(-spec.arena, Math.min(spec.arena, p.z + fz * s * SIM_DT));
      if (p.body) {
        p.body.setNextKinematicTranslation({ x: p.x, y: 0, z: p.z });
        const half = p.heading / 2;
        p.body.setNextKinematicRotation({
          x: 0,
          y: Math.sin(half),
          z: 0,
          w: Math.cos(half),
        });
      }
    }

    world.step();
    this.elapsed += SIM_DT;
    this.timeLeft = Math.max(0, spec.timeLimit - this.elapsed);

    // clear metric (same displacement rule as solo)
    let cleared = 0;
    let protectedHit = 0;
    for (let i = 0; i < this.blockBodies.length; i++) {
      const b = spec.blocks[i]!;
      if (this.clearedFlags[i]) {
        if (b.keep) protectedHit++;
        else cleared++;
        continue;
      }
      const t = this.blockBodies[i]!.translation();
      const dx = t.x - b.p[0];
      const dz = t.z - b.p[2];
      const dy = b.p[1] - t.y;
      if (dx * dx + dz * dz > 0.55 || dy > Math.max(0.35, b.h[1] * 0.7)) {
        this.clearedFlags[i] = 1;
        if (b.keep) protectedHit++;
        else cleared++;
      }
    }

    this.lastCleared = cleared;

    // end conditions
    if (protectedHit > 0) {
      this.end(false, "protected");
      return;
    }
    if (spec.clearable > 0 && cleared >= Math.ceil(spec.clearable * TARGET)) {
      this.end(true, "cleared");
      return;
    }
    if (this.timeLeft <= 0) {
      this.end(false, "time");
      return;
    }

    // snapshot every Nth step — only what moved since last send
    this.stepCount++;
    if (this.stepCount % SNAP_EVERY !== 0) return;

    const moved: number[][] = [];
    for (let i = 0; i < this.blockBodies.length; i++) {
      const t = this.blockBodies[i]!.translation();
      const j = i * 3;
      const dx = t.x - this.lastSent[j]!;
      const dy = t.y - this.lastSent[j + 1]!;
      const dz = t.z - this.lastSent[j + 2]!;
      if (dx * dx + dy * dy + dz * dz < 0.0009) continue;
      this.lastSent[j] = t.x;
      this.lastSent[j + 1] = t.y;
      this.lastSent[j + 2] = t.z;
      const q = this.blockBodies[i]!.rotation();
      moved.push([
        i,
        Math.round(t.x * 100) / 100,
        Math.round(t.y * 100) / 100,
        Math.round(t.z * 100) / 100,
        Math.round(q.x * 1000) / 1000,
        Math.round(q.y * 1000) / 1000,
        Math.round(q.z * 1000) / 1000,
        Math.round(q.w * 1000) / 1000,
      ]);
    }

    this.broadcast({
      t: "snap",
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        x: Math.round(p.x * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        h: Math.round(p.heading * 1000) / 1000,
        s: Math.round(p.speed * 100) / 100,
      })),
      blocks: moved,
      cleared,
      total: spec.clearable,
      rem: Math.round(this.timeLeft * 10) / 10,
    });
  }

  private end(win: boolean, reason: string) {
    this.phase = "ended";
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.broadcast({
      t: "end",
      win,
      reason,
      timeMs: Math.round(this.elapsed * 1000),
      level: this.level,
      cleared: this.lastCleared,
      total: this.spec?.clearable ?? 0,
    });
  }

  destroy() {
    this.teardownWorld();
    this.phase = "ended";
  }
}
