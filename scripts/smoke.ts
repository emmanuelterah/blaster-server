/**
 * End-to-end smoke test against a running server + database.
 *
 *   npm run dev        (terminal 1)
 *   npm run smoke      (terminal 2)
 */
const BASE = process.env.BLASTER_API ?? "http://localhost:4000";

let failures = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  const mark = ok ? "✓" : "✗";
  console.log(`${mark} ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}

async function j(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: (await res.json()) as any };
}

// 1 — health
const health = await j("/healthz");
check("healthz ok + db", health.body.ok === true && health.body.db === true, health.body);

// 2 — guest session
const guest = await j("/api/auth/guest", {
  method: "POST",
  body: JSON.stringify({ handle: `smoke_${Date.now() % 100000}` }),
});
check("guest login", guest.status === 200 && !!guest.body.token, guest.body);
const token = guest.body.token as string;
const auth = { authorization: `Bearer ${token}` };

// 3 — submit a plausible run
const run = await j("/api/runs", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ level: 1, timeMs: 42_500, blocksCleared: 18, blocksTotal: 20 }),
});
check(
  "run accepted with rank",
  run.status === 200 && run.body.recorded === true && run.body.rank >= 1,
  run.body
);

// 4 — implausible run rejected
const cheat = await j("/api/runs", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ level: 1, timeMs: 500, blocksCleared: 20, blocksTotal: 20 }),
});
check("cheated run rejected (422)", cheat.status === 422, cheat.body);

// 5 — unauthenticated submit rejected
const anon = await j("/api/runs", {
  method: "POST",
  body: JSON.stringify({ level: 1, timeMs: 42_500, blocksCleared: 18, blocksTotal: 20 }),
});
check("anonymous submit rejected (401)", anon.status === 401, anon.body);

// 6 — level leaderboard contains us
const lb = await j("/api/leaderboard?level=1&limit=10");
const found = (lb.body.entries as any[]).some(
  (e) => e.handle === guest.body.player.handle
);
check("level leaderboard lists the run", lb.status === 200 && found, lb.body);

// 7 — career board
const career = await j("/api/leaderboard");
check(
  "career board responds",
  career.status === 200 && career.body.scope === "career",
  career.body
);

// 8 — me + progression updated
const me = await j("/api/auth/me", { headers: auth });
check(
  "progression advanced to level 2",
  me.status === 200 && me.body.progress.highestLevel === 2,
  me.body
);

// 9 — public profile
const prof = await j(`/api/players/${guest.body.player.handle}`);
check(
  "public profile with bests",
  prof.status === 200 && prof.body.bests.length === 1,
  prof.body
);

console.log(failures === 0 ? "\nALL SMOKE TESTS PASSED" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
