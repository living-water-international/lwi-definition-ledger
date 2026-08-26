/**
 * Local ruling capture — no external tools, no backend.
 * Rulings record into localStorage instantly, render on the card as
 * "pending sync", and export as a JSON file the facilitator imports with
 * sync/import-rulings.js. Git history of decisions/ stays the audit trail.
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

const KEY = "ledger-rulings-v1";
const NAME_KEY = "ledger-reviewer-name";

function read(): LocalRuling[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LocalRuling[]) : [];
  } catch { return []; }
}

function write(rows: LocalRuling[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* private mode: session-only */ }
}

export function pendingRulings(): LocalRuling[] {
  return read();
}

export function recordRuling(r: Omit<LocalRuling, "responseId" | "recordedAt">): LocalRuling {
  const full: LocalRuling = {
    ...r,
    responseId: (crypto.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    recordedAt: new Date().toISOString(),
  };
  const rows = read();
  rows.push(full);
  write(rows);
  return full;
}

export function removeRuling(responseId: string): void {
  write(read().filter((r) => r.responseId !== responseId));
}

export function clearRulings(): void {
  write([]);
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
      version: 1,
      exported: new Date().toISOString(),
      rulings: read(),
    },
    null,
    1,
  );
}
