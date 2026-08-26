/**
 * Local capture — no external tools, no backend.
 * Rulings AND closures record into localStorage instantly, render as
 * "pending sync", and export as a JSON file the facilitator imports with
 * sync/import-rulings.js. Git history of decisions/ + cards/ is the audit trail.
 */
export interface LocalRuling {
  responseId: string;
  cardId: string;
  team: string;
  ruling: string;
  rationale?: string;
  respondent?: string;
  recordedAt: string;
}

export interface LocalClosure {
  responseId: string;
  cardId: string;
  outcome: "closed-unified" | "closed-split";
  note?: string;
  closedBy?: string;
  recordedAt: string;
}

const KEY = "ledger-rulings-v1";
const CLOSE_KEY = "ledger-closures-v1";
const NAME_KEY = "ledger-reviewer-name";

function readList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch { return []; }
}

function writeList<T>(key: string, rows: T[]): void {
  try { localStorage.setItem(key, JSON.stringify(rows)); } catch { /* private mode: session-only */ }
}

const newId = () =>
  crypto.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// ---- rulings ----

export function pendingRulings(): LocalRuling[] {
  return readList<LocalRuling>(KEY);
}

export function recordRuling(r: Omit<LocalRuling, "responseId" | "recordedAt">): LocalRuling {
  const full: LocalRuling = { ...r, responseId: newId(), recordedAt: new Date().toISOString() };
  const rows = readList<LocalRuling>(KEY);
  rows.push(full);
  writeList(KEY, rows);
  return full;
}

export function removeRuling(responseId: string): void {
  writeList(KEY, readList<LocalRuling>(KEY).filter((r) => r.responseId !== responseId));
}

// ---- closures (facilitator action: drag to Settled, or Close button) ----

export function pendingClosures(): LocalClosure[] {
  return readList<LocalClosure>(CLOSE_KEY);
}

export function recordClosure(c: Omit<LocalClosure, "responseId" | "recordedAt">): LocalClosure {
  const full: LocalClosure = { ...c, responseId: newId(), recordedAt: new Date().toISOString() };
  // one pending closure per card — replacing supersedes the previous local one
  const rows = readList<LocalClosure>(CLOSE_KEY).filter((x) => x.cardId !== c.cardId);
  rows.push(full);
  writeList(CLOSE_KEY, rows);
  return full;
}

export function removeClosure(responseId: string): void {
  writeList(CLOSE_KEY, readList<LocalClosure>(CLOSE_KEY).filter((r) => r.responseId !== responseId));
}

export function pendingClosureFor(cardId: string): LocalClosure | undefined {
  return readList<LocalClosure>(CLOSE_KEY).find((c) => c.cardId === cardId);
}

// ---- session ----

export function clearAll(): void {
  writeList(KEY, []);
  writeList(CLOSE_KEY, []);
}

export function reviewerName(): string {
  try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; }
}

export function setReviewerName(name: string): void {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
}

export function exportPayload(): string {
  return JSON.stringify(
    {
      format: "lwi-definition-ledger-rulings",
      version: 2,
      exported: new Date().toISOString(),
      rulings: readList<LocalRuling>(KEY),
      closures: readList<LocalClosure>(CLOSE_KEY),
    },
    null,
    1,
  );
}
