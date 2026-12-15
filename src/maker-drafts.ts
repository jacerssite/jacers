// Level editor drafts kept on this device. They save while you build, even
// when the level is unfinished, so work is never lost. Keys use a "jacer-"
// prefix so they are not mixed into synced game progress ("orbit-" keys).
import type { LevelMakerDraft } from "./types";

export type MakerDraftScope = "community" | "workshop";
export type StoredMakerDraft = { id: string; savedAt: number; draft: LevelMakerDraft };

export const MAX_MAKER_DRAFTS = 20;
const storageKey = (scope: MakerDraftScope) => `jacer-maker-drafts-${scope}`;

function isStoredDraft(value: unknown): value is StoredMakerDraft {
    if (!value || typeof value !== "object") return false;
    const entry = value as Partial<StoredMakerDraft>;
    return typeof entry.id === "string" && typeof entry.savedAt === "number" && Boolean(entry.draft) && Array.isArray(entry.draft?.tiles);
}

export function listMakerDrafts(scope: MakerDraftScope): StoredMakerDraft[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(scope)) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter(isStoredDraft).sort((first, second) => second.savedAt - first.savedAt) : [];
    } catch {
        return [];
    }
}

function writeDrafts(scope: MakerDraftScope, drafts: StoredMakerDraft[]) {
    try {
        localStorage.setItem(storageKey(scope), JSON.stringify(drafts.slice(0, MAX_MAKER_DRAFTS)));
        return true;
    } catch {
        return false;
    }
}

export function newMakerDraftId() {
    return `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Saves or updates one draft. Returns false when the device refused to store it. */
export function saveMakerDraft(scope: MakerDraftScope, id: string, draft: LevelMakerDraft) {
    const others = listMakerDrafts(scope).filter((entry) => entry.id !== id);
    // A playtest clear belongs to one editing session, so it is not stored.
    const stored: LevelMakerDraft = { ...draft, localDraftId: id, clearedSignature: undefined };
    return writeDrafts(scope, [{ id, savedAt: Date.now(), draft: stored }, ...others]);
}

export function deleteMakerDraft(scope: MakerDraftScope, id: string) {
    writeDrafts(scope, listMakerDrafts(scope).filter((entry) => entry.id !== id));
}

/** True when a draft has anything worth keeping (a name or at least one tile). */
export function draftHasContent(draft: LevelMakerDraft) {
    return Boolean(draft.name.trim()) || draft.tiles.some((tile) => tile !== "empty") || draft.flippedTiles.some((tile) => tile !== "empty");
}

export function describeDraftAge(savedAt: number, now = Date.now()) {
    const minutes = Math.round((now - savedAt) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
}
