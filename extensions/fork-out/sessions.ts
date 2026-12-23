import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { SessionManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

const FORK_DRAFT = "pi-fork-out-fork-draft";
const FORK_DRAFT_APPLIED = "pi-fork-out-fork-draft-applied";

type SessionSource = ExtensionContext["sessionManager"];
type ForkDraft = { id: string; text: string };

// Omit draftText to preserve draft state; pass null to fork without an inherited draft.
export function createBranch(source: SessionSource, leafId: string | null, draftText?: string | null) {
	const parentSession = source.getSessionFile();
	if (!parentSession) throw new Error("Session persistence is disabled; start Pi without --no-session");

	// Read recorded entries, including those not yet flushed to disk.
	// Branch only a detached copy; never replace the running session.
	const snapshot = SessionManager.inMemory(source.getCwd(), undefined, leafId ? source.getEntries() : undefined);
	if (leafId) snapshot.createBranchedSession(leafId);
	if (draftText === null) {
		const draft = getPendingForkDraft(snapshot);
		if (draft) snapshot.appendCustomEntry(FORK_DRAFT_APPLIED, { draftId: draft.id });
	} else if (draftText !== undefined) {
		snapshot.appendCustomEntry(FORK_DRAFT, { text: draftText });
	}

	const branch = SessionManager.create(source.getCwd(), resolve(source.getSessionDir()), { parentSession: resolve(parentSession) });
	const file = branch.getSessionFile();
	const header = branch.getHeader();
	if (!file || !header) throw new Error("Could not create the branched session");

	return {
		file,
		save() {
			// The child needs a --session file even when only setup or draft entries exist.
			const lines = [header, ...snapshot.getEntries()].map((entry) => JSON.stringify(entry));
			mkdirSync(branch.getSessionDir(), { recursive: true });
			writeFileSync(file, `${lines.join("\n")}\n`, { flag: "wx" });
			return file;
		},
	};
}

export function getPendingForkDraft(source: SessionSource): ForkDraft | undefined {
	let draft: ForkDraft | undefined;
	const applied = new Set<string>();
	for (const entry of source.getBranch()) {
		if (entry.type !== "custom" || !entry.data || typeof entry.data !== "object") continue;
		const data = entry.data as { draftId?: unknown; text?: unknown };
		if (entry.customType === FORK_DRAFT && typeof data.text === "string") {
			draft = { id: entry.id, text: data.text };
		}
		if (entry.customType === FORK_DRAFT_APPLIED && typeof data.draftId === "string") {
			applied.add(data.draftId);
		}
	}
	return draft && !applied.has(draft.id) ? draft : undefined;
}

export function markForkDraftApplied(pi: Pick<ExtensionAPI, "appendEntry">, draft: ForkDraft): void {
	pi.appendEntry(FORK_DRAFT_APPLIED, { draftId: draft.id });
}
