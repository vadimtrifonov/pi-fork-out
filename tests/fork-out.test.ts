import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseArgs, SessionManager, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import extension from "../extensions/fork-out/index.ts";
import { getPendingForkDraft } from "../extensions/fork-out/sessions.ts";
import type { LaunchRequest } from "../extensions/fork-out/terminals/index.ts";
import { herdr } from "../extensions/fork-out/terminals/herdr.ts";
import { assistantMessage } from "./fixtures.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

function launchedFile(request: LaunchRequest) {
	const { session } = parseArgs(request.argv.slice(2));
	assert.ok(session);
	return session;
}

function mockLaunch(t: TestContext, error?: Error) {
	const launch = t.mock.fn(async (_request: LaunchRequest) => {
		if (error) throw error;
	});
	t.mock.method(herdr, "prepareLaunch", (request: LaunchRequest) => () => launch(request));
	return launch;
}

function harness(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "pi-fork-out-workflow-"));
	const source = SessionManager.create(root, join(root, "sessions"));
	const env = process.env;
	process.env = { ...env, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_BIN_PATH: join(root, "herdr") };
	t.after(() => {
		process.env = env;
		rmSync(root, { recursive: true, force: true });
	});
	const commands = new Map<string, Command>();
	const notifications: { message: string; level?: string }[] = [];
	let start!: (event: { type: "session_start" }, ctx: ExtensionCommandContext) => void | Promise<void>;
	const ui = {
		notify(message: string, level?: string) { notifications.push({ message, level }); },
		custom: t.mock.fn(async (): Promise<string | undefined> => undefined),
		setEditorText: t.mock.fn((_text: string) => {}),
	};
	const ctx = { cwd: root, mode: "tui", sessionManager: source, ui } as unknown as ExtensionCommandContext;
	extension({
		on(_event: string, handler: typeof start) { start = handler; },
		registerCommand(name: string, command: Command) { commands.set(name, command); },
		appendEntry(customType: string, data: unknown) { (ctx.sessionManager as SessionManager).appendCustomEntry(customType, data); },
	} as unknown as ExtensionAPI);
	return { source, ctx, ui, commands, notifications, start: () => start({ type: "session_start" }, ctx) };
}

test("both commands complete only unfinished destinations", async (t) => {
	for (const command of harness(t).commands.values()) {
		const complete = command.getArgumentCompletions!;
		assert.equal((await complete("  RI"))?.[0].value, "right");
		assert.equal(await complete("right"), null);
		assert.equal(await complete("right down"), null);
	}
});

test("clone-out opens a copy at the current position in a right-hand pane", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	const leaf = h.source.appendMessage({ role: "user", content: "Second prompt", timestamp: 2 });
	const parentFile = h.source.getSessionFile()!;
	const original = readFileSync(parentFile, "utf8");
	const launch = mockLaunch(t);

	await h.commands.get("clone-out")!.handler("", h.ctx);

	assert.equal(launch.mock.callCount(), 1);
	const [request] = launch.mock.calls[0].arguments;
	assert.equal(request.cwd, h.ctx.cwd);
	assert.equal(request.destination, "right");
	assert.ok(existsSync(launchedFile(request)));
	const copy = SessionManager.open(launchedFile(request));
	assert.equal(copy.getHeader()!.parentSession, parentFile);
	assert.equal(copy.getLeafId(), leaf);
	assert.equal(getPendingForkDraft(copy), undefined);
	assert.equal(h.ui.custom.mock.callCount(), 0);
	const notification = h.notifications.at(-1)!;
	assert.equal(notification.level, "info");
	assert.ok(notification.message.trim());
	assert.equal(h.source.getLeafId(), leaf);
	assert.equal(readFileSync(parentFile, "utf8"), original);
});

test("fork-out opens the selected history and draft at the requested destination", async (t) => {
	const h = harness(t);
	const first = h.source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	const selected = h.source.appendMessage({ role: "user", content: "Second prompt", timestamp: 2 });
	h.ui.custom.mock.mockImplementation(async () => selected);
	const parentFile = h.source.getSessionFile()!;
	const original = readFileSync(parentFile, "utf8");
	const launch = mockLaunch(t);

	await h.commands.get("fork-out")!.handler("down", h.ctx);

	assert.equal(launch.mock.callCount(), 1);
	const [request] = launch.mock.calls[0].arguments;
	assert.equal(request.cwd, h.ctx.cwd);
	assert.equal(request.destination, "down");
	assert.ok(existsSync(launchedFile(request)));
	const copy = SessionManager.open(launchedFile(request));
	assert.equal(copy.getHeader()!.parentSession, parentFile);
	assert.ok(copy.getEntry(first));
	assert.equal(copy.getEntry(selected), undefined);
	assert.equal(getPendingForkDraft(copy)?.text, "Second prompt");
	const notification = h.notifications.at(-1)!;
	assert.equal(notification.level, "info");
	assert.ok(notification.message.trim());
	assert.equal(h.source.getLeafId(), selected);
	assert.equal(readFileSync(parentFile, "utf8"), original);
});

test("rejected launch arguments leave neither a session copy nor a pending draft", async (t) => {
	const h = harness(t);
	const selected = h.source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	h.ui.custom.mock.mockImplementation(async () => selected);
	const argv = process.argv;
	t.after(() => { process.argv = argv; });
	process.argv = [...argv.slice(0, 2), "--system-prompt", "two\nlines"];

	await h.commands.get("fork-out")!.handler("", h.ctx);

	assert.match(h.notifications.at(-1)!.message, /control characters.*file paths/);
	assert.deepEqual(readdirSync(h.source.getSessionDir()), [basename(h.source.getSessionFile()!)]);
});

test("launch failure keeps the session copy and reports its path", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	const launch = mockLaunch(t, new Error("adapter failed"));

	await h.commands.get("clone-out")!.handler("", h.ctx);

	assert.equal(launch.mock.callCount(), 1);
	const sessionFile = launchedFile(launch.mock.calls[0].arguments[0]);
	assert.ok(existsSync(sessionFile));
	assert.equal(SessionManager.open(sessionFile).getHeader()!.parentSession, h.source.getSessionFile());
	const notification = h.notifications.at(-1)!;
	assert.equal(notification.level, "error");
	assert.match(notification.message, /adapter failed/);
	assert.ok(notification.message.includes(sessionFile));
});

test("forking after an assistant reply preserves the full history and opens without a draft", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Review the file", timestamp: 1 });
	h.source.appendMessage(assistantMessage("Checking the file", {
		stopReason: "toolUse",
		content: [{ type: "toolCall", id: "read-1", name: "read", arguments: { path: "index.ts" } }],
	}));
	h.source.appendMessage({ role: "toolResult", toolCallId: "read-1", toolName: "read", content: [{ type: "text", text: "File contents" }], isError: false, timestamp: 2 });
	const reply = h.source.appendMessage(assistantMessage("", {
		content: [{ type: "thinking", thinking: "Reasoning", thinkingSignature: "signature" }, { type: "text", text: "The review is complete.\nNo changes are needed." }],
		endTurn: true,
	}));
	const later = h.source.appendMessage({ role: "user", content: "Next question", timestamp: 3 });
	const parentFile = h.source.getSessionFile()!;
	const original = readFileSync(parentFile, "utf8");
	h.ui.custom.mock.mockImplementation(async () => reply);
	const launch = mockLaunch(t);
	await h.commands.get("fork-out")!.handler("tab", h.ctx);
	assert.equal(launch.mock.callCount(), 1);
	const request = launch.mock.calls[0].arguments[0];
	assert.equal(request.destination, "tab");
	const copy = SessionManager.open(launchedFile(request));
	assert.deepEqual(copy.getEntries(), h.source.getBranch(reply));
	assert.equal(copy.getEntry(later), undefined);
	assert.equal(copy.getHeader()!.parentSession, parentFile);
	assert.equal(getPendingForkDraft(copy), undefined);
	h.ctx.sessionManager = copy;
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 0);
	assert.equal(h.source.getLeafId(), later);
	assert.equal(readFileSync(parentFile, "utf8"), original);
});

test("forking at a historical draft marker keeps the entry without restoring its draft", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Earlier context", timestamp: 1 });
	const draft = h.source.appendCustomEntry("pi-fork-out-fork-draft", { text: "Historical prompt" });
	await h.start();
	assert.equal(getPendingForkDraft(h.source), undefined);
	const editorCalls = h.ui.setEditorText.mock.callCount();
	const leaf = h.source.appendMessage({ role: "user", content: "Submitted prompt", timestamp: 2 });
	const original = readFileSync(h.source.getSessionFile()!, "utf8");
	h.ui.custom.mock.mockImplementation(async () => draft);
	const launch = mockLaunch(t);

	await h.commands.get("fork-out")!.handler("tab", h.ctx);

	assert.equal(launch.mock.callCount(), 1);
	const copy = SessionManager.open(launchedFile(launch.mock.calls[0].arguments[0]));
	assert.deepEqual(copy.getEntry(draft), h.source.getEntry(draft));
	assert.equal(copy.getEntry(leaf), undefined);
	assert.equal(getPendingForkDraft(copy), undefined);
	h.ctx.sessionManager = copy;
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), editorCalls);
	assert.equal(h.source.getLeafId(), leaf);
	assert.equal(readFileSync(h.source.getSessionFile()!, "utf8"), original);
});

test("forking after compaction preserves compacted context without a draft", async (t) => {
	for (const keepRecent of [true, false]) {
		await t.test(keepRecent ? "retained messages" : "summary only", async (t) => {
			const h = harness(t);
			h.source.appendMessage({ role: "system", content: "System checkpoint", timestamp: 0 });
			const old = h.source.appendMessage({ role: "user", content: "Summarized prompt", timestamp: 1 });
			h.source.appendMessage(assistantMessage("Summarized reply"));
			const kept = h.source.appendMessage({ role: "user", content: "Retained prompt", timestamp: 2 });
			h.source.appendMessage(assistantMessage("Retained reply"));
			const summary = "Decisions and progress so far.";
			const compaction = h.source.appendCompaction(summary, keepRecent ? kept : null, 50000);
			const later = h.source.appendMessage({ role: "user", content: "Later prompt", timestamp: 3 });
			const parentFile = h.source.getSessionFile()!;
			const original = readFileSync(parentFile, "utf8");
			h.ui.custom.mock.mockImplementation(async () => compaction);
			const launch = mockLaunch(t);
			await h.commands.get("fork-out")!.handler("tab", h.ctx);
			assert.equal(launch.mock.callCount(), 1);
			const copy = SessionManager.open(launchedFile(launch.mock.calls[0].arguments[0]));
			assert.deepEqual(copy.getEntries(), JSON.parse(JSON.stringify(h.source.getBranch(compaction))));
			assert.ok(copy.getEntry(old), "raw pre-compaction history is preserved");
			assert.equal(copy.getEntry(later), undefined);
			assert.equal(copy.getHeader()!.parentSession, parentFile);
			assert.equal(getPendingForkDraft(copy), undefined);
			const context = copy.buildSessionContext().messages;
			assert.deepEqual(context.map((message) => message.role), keepRecent
				? ["system", "compactionSummary", "user", "assistant"]
				: ["system", "compactionSummary"]);
			assert.equal(context[0].role === "system" && context[0].content, "System checkpoint");
			assert.equal(context[1].role === "compactionSummary" && context[1].summary, summary);
			if (keepRecent) assert.equal(context[2].role === "user" && context[2].content, "Retained prompt");
			h.ctx.sessionManager = copy;
			await h.start();
			assert.equal(h.ui.setEditorText.mock.callCount(), 0);
			assert.equal(h.source.getLeafId(), later);
			assert.equal(readFileSync(parentFile, "utf8"), original);
		});
	}
});

test("invalid destinations, cancelled selection, and non-interactive mode create no copies or launches", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	const files = readdirSync(h.source.getSessionDir());
	const launch = mockLaunch(t);
	await h.commands.get("fork-out")!.handler("invalid", h.ctx);
	assert.equal(h.ui.custom.mock.callCount(), 0);
	assert.equal(h.notifications.at(-1)!.level, "error");
	assert.match(h.notifications.at(-1)!.message, /\/fork-out/);
	await h.commands.get("fork-out")!.handler("tab", h.ctx);
	assert.equal(h.ui.custom.mock.callCount(), 1);
	h.ctx.mode = "rpc";
	await h.commands.get("clone-out")!.handler("tab", h.ctx);
	assert.match(h.notifications.at(-1)!.message, /requires interactive mode/);
	assert.equal(launch.mock.callCount(), 0);
	assert.deepEqual(readdirSync(h.source.getSessionDir()), files);
});

test("session startup restores the fork draft only once and only in the interactive editor", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Earlier prompt", timestamp: 1 });
	h.source.appendCustomEntry("pi-fork-out-fork-draft", { text: "Edit this prompt" });
	h.ctx.mode = "rpc";
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 0);
	assert.ok(getPendingForkDraft(h.source));
	h.ctx.mode = "tui";
	await h.start();
	assert.deepEqual(h.ui.setEditorText.mock.calls[0].arguments, ["Edit this prompt"]);
	h.ctx.sessionManager = SessionManager.open(h.source.getSessionFile()!);
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 1);
	assert.equal(getPendingForkDraft(h.ctx.sessionManager), undefined);
});
