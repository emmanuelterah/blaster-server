/** Handle hygiene shared by guest + registered signup. */

const HANDLE_RE = /^[a-zA-Z0-9_]{3,16}$/;

export function isValidHandle(handle: string): boolean {
  return HANDLE_RE.test(handle);
}

/** Strips a free-text name down to a legal handle, or null if hopeless. */
export function sanitizeHandle(raw: string): string | null {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 16);
  return isValidHandle(cleaned) ? cleaned : null;
}

const ADJ = ["dusty", "heavy", "rusty", "turbo", "mega", "iron", "steel", "wild"];
const NOUN = ["dozer", "blade", "track", "rig", "piston", "gear", "rubble"];

/** Random default handle for anonymous guests, e.g. "turbo_dozer_482". */
export function randomHandle(): string {
  const a = ADJ[Math.floor(Math.random() * ADJ.length)];
  const n = NOUN[Math.floor(Math.random() * NOUN.length)];
  const num = Math.floor(Math.random() * 900) + 100;
  return `${a}_${n}_${num}`.slice(0, 16);
}
