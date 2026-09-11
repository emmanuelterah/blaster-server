/**
 * Realtime gateway (DESIGN.md §8.4) — WebSocket rooms for co-op demolition.
 *
 * Attached to the same HTTP server as the REST API on path /rt. Protocol
 * (JSON, one message per frame):
 *
 *   C→S  {t:"create", d:district, handle}      → lobby
 *   C→S  {t:"join", code, handle}              → lobby (or error)
 *   C→S  {t:"start", next?:boolean}            host only — begin / next level
 *   C→S  {t:"input", th, st, br}               driving input, ~15Hz
 *   S→C  {t:"lobby", code, players, host, ...} room roster
 *   S→C  {t:"go", spec, level}                 authoritative site + countdown
 *   S→C  {t:"snap", players, blocks, ...}      state snapshot, ~10Hz
 *   S→C  {t:"end", win, reason, timeMs}        run over
 *   S→C  {t:"error", message}
 */

import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import RAPIER from "@dimforge/rapier3d-compat";
import { Room, type PlayerSlot } from "./room.js";

const rooms = new Map<string, Room>();

function makeCode(): string {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
  return rooms.has(c) ? makeCode() : c;
}

export async function attachRealtime(server: HttpServer) {
  await RAPIER.init();

  const wss = new WebSocketServer({ server, path: "/rt" });

  wss.on("connection", (ws: WebSocket) => {
    let room: Room | null = null;
    let slot: PlayerSlot | null = null;

    const send = (msg: object | string) =>
      ws.readyState === ws.OPEN
        ? ws.send(typeof msg === "string" ? msg : JSON.stringify(msg))
        : undefined;

    ws.on("message", (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      switch (msg.t) {
        case "create": {
          if (room) return;
          const district = typeof msg.d === "string" ? msg.d : "yards";
          const handle =
            typeof msg.handle === "string" && msg.handle.trim()
              ? msg.handle.trim().slice(0, 16)
              : "OPERATOR";
          const r = new Room(makeCode(), district, RAPIER);
          rooms.set(r.code, r);
          room = r;
          slot = r.addPlayer(handle, (s) => send(s));
          send({ t: "you", id: slot.id });
          r.broadcastLobby();
          break;
        }
        case "join": {
          if (room) return;
          const code = String(msg.code ?? "").toUpperCase();
          const r = rooms.get(code);
          if (!r) return send({ t: "error", message: "No such crew code." });
          if (r.full) return send({ t: "error", message: "Crew is full." });
          if (r.phase === "running")
            return send({ t: "error", message: "Crew is mid-demolition." });
          const handle =
            typeof msg.handle === "string" && msg.handle.trim()
              ? msg.handle.trim().slice(0, 16)
              : "OPERATOR";
          room = r;
          slot = r.addPlayer(handle, (s) => send(s));
          send({ t: "you", id: slot.id });
          r.broadcastLobby();
          break;
        }
        case "start": {
          if (!room || !slot) return;
          if (slot.id !== room.hostId) return;
          room.start(Boolean(msg.next));
          break;
        }
        case "input": {
          if (!slot) return;
          slot.input.th = Math.max(-1, Math.min(1, Number(msg.th) || 0));
          slot.input.st = Math.max(-1, Math.min(1, Number(msg.st) || 0));
          slot.input.br = Boolean(msg.br);
          break;
        }
      }
    });

    ws.on("close", () => {
      if (room && slot) {
        room.removePlayer(slot.id);
        if (room.empty) rooms.delete(room.code);
      }
    });
  });

  return wss;
}
