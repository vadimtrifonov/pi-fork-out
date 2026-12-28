import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { open, readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { contentText } from "@earendil-works/pi-ai";
import {
	convertToLlm, parseSessionEntries, SessionManager, type ExtensionContext, type SessionEntry,
} from "@earendil-works/pi-coding-agent";

type SessionSource = ExtensionContext["sessionManager"];

export function getConversation(source: SessionSource) {
	const file = source.getSessionFile();
	if (!file) throw new Error("Session persistence is disabled; start Pi without --no-session");

	const entries = source.getBranch();
	const hasMessages = entries.some((entry) =>
		entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant")
	);
	if (!hasMessages) throw new Error("Send a message before cloning or forking this session.");
	if (!existsSync(file)) throw new Error(`The parent session file is missing: ${file}`);
	return { source, entries, parentSession: resolve(file) };
}

// The first interactive open consumes the marker, even when recovering a failed launch with /resume.
const draftSuffix = ".pi-fork-out-draft";

function copyBranch(source: SessionSource, leafId: string | null) {
	if (leafId === null) return { entries: [], sharedHistory: false };
	// Let Pi resolve labels and compactions without replacing the running session.
	const snapshot = SessionManager.inMemory(source.getCwd(), undefined, source.getEntries());
	snapshot.createBranchedSession(leafId);
	// A fork before the first prompt may copy only setup or excluded shell commands.
	const sharedHistory = convertToLlm(snapshot.buildSessionContext().messages).some(m => m.role !== "system");
	return { entries: snapshot.getEntries(), sharedHistory };
}

export function createBranch(conversation: ReturnType<typeof getConversation>, forkAt?: SessionEntry) {
	const { source, parentSession, entries } = conversation;
	// A clone includes the leaf. A fork at a user message opens just before it.
	const selected = forkAt ?? entries.at(-1)!;
	const draft = forkAt?.type === "message" && forkAt.message.role === "user";
	const leafId = draft ? selected.parentId : selected.id;

	const branch = SessionManager.create(source.getCwd(), resolve(source.getSessionDir()), { parentSession });
	const file = branch.getSessionFile();
	const header = branch.getHeader();
	if (!file || !header) throw new Error("Could not create the branched session");

	return {
		file,
		save() {
			const { entries, sharedHistory } = copyBranch(source, leafId);
			const child = { ...header, forkOutSharedHistory: sharedHistory };
			const lines = [child, ...entries].map((entry) => {
				// Preserve links without copying discarded prompts from older forks into share exports.
				if (entry.type === "custom" && entry.customType === "pi-fork-out-fork-draft") {
					return JSON.stringify({ ...entry, data: undefined });
				}
				return JSON.stringify(entry);
			});
			// Even a fork before the first prompt needs a file for --session.
			mkdirSync(branch.getSessionDir(), { recursive: true });
			writeFileSync(file, `${lines.join("\n")}\n`, { flag: "wx" });
			if (draft) writeFileSync(file + draftSuffix, selected.id, { flag: "wx" });
			return file;
		},
	};
}

export async function takeDraft(source: SessionSource): Promise<string | undefined> {
	const parent = source.getHeader()?.parentSession;
	const sessionFile = source.getSessionFile();
	if (!parent || !sessionFile) return;

	const marker = sessionFile + draftSuffix;
	let id: string;
	try {
		id = await readFile(marker, "utf8");
		await unlink(marker);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}

	// Read just the selected message without loading another session tree or letting Pi repair the parent file.
	const file = await open(parent, "r");
	try {
		for await (const line of file.readLines()) {
			if (!line.includes(id)) continue;
			const [entry] = parseSessionEntries(line);
			if (entry?.id === id && entry.type === "message" && entry.message.role === "user") {
				return contentText(entry.message.content, "");
			}
		}
	} finally {
		await file.close();
	}
	throw new Error("Could not find the selected user message in the parent session.");
}
