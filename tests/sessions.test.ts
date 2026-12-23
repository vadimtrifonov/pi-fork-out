import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createBranch, getConversation } from "../extensions/fork-out/sessions.ts";
import { assistantMessage } from "./fixtures.ts";

function sourceSession(t: TestContext): SessionManager {
	const directory = mkdtempSync(join(tmpdir(), "pi-fork-out-sessions-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	return SessionManager.create(directory, join(directory, "sessions"));
}

test("cloning copies only the selected path, preserves metadata, and leaves the parent untouched", (t) => {
	const source = sourceSession(t);
	source.appendModelChange("openai", "gpt-4o");
	const first = source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	source.appendCustomEntry("other-extension", { preserved: true });
	source.appendCompaction("Summary", first, 500);
	const leaf = source.appendThinkingLevelChange("high");
	source.branch(first);
	const alternative = source.appendMessage({ role: "user", content: "Other branch", timestamp: 2 });
	source.branch(leaf);
	const parentFile = source.getSessionFile()!;
	const originalFile = readFileSync(parentFile, "utf8");
	const originalEntries = structuredClone(source.getEntries());
	const copyFile = createBranch(getConversation(source)).save();
	const copy = SessionManager.open(copyFile);

	assert.notEqual(copyFile, parentFile);
	assert.notEqual(copy.getSessionId(), source.getSessionId());
	assert.equal(copy.getHeader()!.parentSession, parentFile);
	assert.equal(copy.getCwd(), source.getCwd());
	assert.deepEqual(copy.getEntries(), JSON.parse(JSON.stringify(source.getBranch())));
	assert.equal(copy.getEntry(alternative), undefined);
	assert.equal(source.getLeafId(), leaf);
	assert.deepEqual(source.getEntries(), originalEntries);
	assert.equal(readFileSync(parentFile, "utf8"), originalFile);
});

test("forking at compaction retains the original history and projects only the summary and retained messages", (t) => {
	const source = sourceSession(t);
	const first = source.appendMessage({ role: "user", content: "Summarized prompt", timestamp: 1 });
	source.appendMessage(assistantMessage("Summarized reply"));
	const kept = source.appendMessage({ role: "user", content: "Retained prompt", timestamp: 2 });
	const id = source.appendCompaction("Summary", kept, 50000);
	source.appendMessage(assistantMessage("Later reply"));

	const file = createBranch(getConversation(source), source.getEntry(id)!).save();
	const copy = SessionManager.open(file);
	assert.ok(copy.getEntry(first));
	assert.deepEqual(copy.buildSessionContext().messages.map(message => message.role), ["compactionSummary", "user"]);
});

test("copying an older fork removes its saved draft text without breaking the entry chain", (t) => {
	const source = sourceSession(t);
	source.appendMessage({ role: "user", content: "Earlier prompt", timestamp: 1 });
	const draft = source.appendCustomEntry("pi-fork-out-fork-draft", { text: "Discarded text" });
	source.appendCustomEntry("pi-fork-out-fork-draft-applied", { draftId: draft });
	source.appendMessage({ role: "user", content: "Revised text", timestamp: 2 });

	const file = createBranch(getConversation(source)).save();
	assert.ok(!readFileSync(file, "utf8").includes("Discarded text"));
	assert.deepEqual(SessionManager.open(file).getBranch().map(e => e.id), source.getBranch().map(e => e.id));
	assert.ok(readFileSync(source.getSessionFile()!, "utf8").includes("Discarded text"));
});

test("a relative session directory stays anchored to the process cwd, not the project", (t) => {
	const dir = sourceSession(t).getSessionDir();
	const project = join(dir, "another project");
	const source = SessionManager.create(project, relative(process.cwd(), dir));
	const leaf = source.appendMessage({ role: "user", content: "Hello", timestamp: 1 });

	const file = createBranch(getConversation(source)).save();
	assert.equal(dirname(file), dir);
	const copy = SessionManager.open(file);
	assert.equal(copy.getCwd(), project);
	assert.equal(copy.getHeader()!.parentSession, resolve(source.getSessionFile()!));
	assert.equal(copy.getLeafId(), leaf);
});

test("a saved parent can branch into a new session directory before the first prompt", (t) => {
	const source = sourceSession(t);
	const setup = source.appendModelChange("openai", "gpt-4o");
	const first = source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	const dir = join(source.getCwd(), "new-store");
	const resumed = SessionManager.open(source.getSessionFile()!, dir);
	rmSync(dir, { recursive: true, force: true });
	const copy = SessionManager.open(createBranch(getConversation(resumed), resumed.getEntry(first)!).save());
	assert.deepEqual(copy.getEntries(), [source.getEntry(setup)]);
	assert.equal(copy.getHeader()!.parentSession, source.getSessionFile());
	assert.throws(() => getConversation(copy), /Send a message/);
});

test("a deleted session file cannot become the parent of a new fork", (t) => {
	const source = sourceSession(t);
	source.appendMessage({ role: "user", content: "Hello", timestamp: 1 });
	rmSync(source.getSessionFile()!);
	assert.throws(() => getConversation(source), /parent session file is missing/);
});

test("non-persistent sessions cannot be copied", () => {
	assert.throws(() => getConversation(SessionManager.inMemory()), /persistence is disabled/);
});
