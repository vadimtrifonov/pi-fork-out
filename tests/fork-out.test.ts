import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import {
	parseArgs, SessionManager, type BeforeAgentStartEvent,
	type ExtensionAPI, type ExtensionCommandContext, type ExtensionHandler, type SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import extension from "../extensions/fork-out/index.ts";
import { createBranch, getConversation } from "../extensions/fork-out/sessions.ts";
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
	const handlers = {} as {
		session_start: ExtensionHandler<SessionStartEvent>;
		before_agent_start: ExtensionHandler<BeforeAgentStartEvent>;
	};
	const ui = {
		notify(message: string, level?: string) { notifications.push({ message, level }); },
		custom: t.mock.fn(async (): Promise<string | undefined> => undefined),
		setEditorText: t.mock.fn((_text: string) => {}),
	};
	const ctx = { cwd: root, mode: "tui", sessionManager: source, ui } as unknown as ExtensionCommandContext;
	extension({
		on<K extends keyof typeof handlers>(event: K, handler: (typeof handlers)[K]) { handlers[event] = handler; },
		registerCommand(name: string, command: Command) { commands.set(name, command); },
	} as unknown as ExtensionAPI);
	return {
		source, ctx, ui, commands, notifications,
		async forkNote(sessionManager = ctx.sessionManager) {
			const event = { type: "before_agent_start", systemPromptOptions: { sections: {} } } as BeforeAgentStartEvent;
			await handlers.before_agent_start(event, { ...ctx, sessionManager });
			return event.systemPromptOptions.sections.fork;
		},
		start(reason: SessionStartEvent["reason"] = "startup") {
			return handlers.session_start({ type: "session_start", reason }, ctx);
		},
	};
}

test("both commands complete only unfinished destinations", async (t) => {
	for (const command of harness(t).commands.values()) {
		const complete = command.getArgumentCompletions!;
		assert.equal((await complete("  RI"))?.[0].value, "right");
		assert.equal(await complete("right"), null);
		assert.equal(await complete("right down"), null);
	}
});

test("clone-out copies the current leaf into a right-hand pane without opening a picker or drafting it", async (t) => {
	const h = harness(t);
	const leaf = h.source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	const launch = mockLaunch(t);
	await h.commands.get("clone-out")!.handler("", h.ctx);

	const [request] = launch.mock.calls[0].arguments;
	assert.equal(request.cwd, h.ctx.cwd);
	assert.equal(request.destination, "right");
	h.ctx.sessionManager = SessionManager.open(launchedFile(request));
	assert.equal(h.ctx.sessionManager.getLeafId(), leaf);
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 0);
	assert.equal(h.ui.custom.mock.callCount(), 0);
	assert.equal(h.notifications.at(-1)?.level, "info");
});

test("fork-out opens before the selected prompt and restores it only in the editor", async (t) => {
	const h = harness(t);
	const first = h.source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	const prompt = "Second prompt\nΩ '$(exit 9)'";
	const selected = h.source.appendMessage({ role: "user", content: prompt, timestamp: 2 });
	h.ui.custom.mock.mockImplementation(async () => selected);
	const launch = mockLaunch(t);
	await h.commands.get("fork-out")!.handler("down", h.ctx);

	const [request] = launch.mock.calls[0].arguments;
	assert.equal(request.destination, "down");
	assert.ok(!request.argv.join(" ").includes("Second prompt"));
	const file = launchedFile(request);
	const copy = SessionManager.open(file);
	assert.deepEqual(copy.getEntries(), h.source.getBranch(first));
	h.ctx.sessionManager = copy;
	await h.start();
	assert.deepEqual(h.ui.setEditorText.mock.calls[0].arguments, [prompt]);
	copy.appendMessage({ role: "user", content: "Revised", timestamp: 3 });
	assert.ok(!readFileSync(file, "utf8").includes("Second prompt"));
	h.ctx.sessionManager = SessionManager.open(file);
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 1, "replaying the launch command must not restore the draft");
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

test("a failed dispatch keeps the fork and /resume restores its draft only once", async (t) => {
	const h = harness(t);
	const selected = h.source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	h.ui.custom.mock.mockImplementation(async () => selected);
	const launch = mockLaunch(t, new Error("adapter failed"));

	await h.commands.get("fork-out")!.handler("", h.ctx);

	assert.equal(launch.mock.callCount(), 1);
	const sessionFile = launchedFile(launch.mock.calls[0].arguments[0]);
	const notification = h.notifications.at(-1)!;
	assert.equal(notification.level, "error");
	assert.match(notification.message, /adapter failed/);
	assert.ok(notification.message.includes(sessionFile));

	const copy = SessionManager.open(sessionFile);
	h.ctx.sessionManager = copy;
	await h.start("resume");
	assert.deepEqual(h.ui.setEditorText.mock.calls[0]?.arguments, ["Prompt"]);
	copy.appendMessage({ role: "user", content: "Replacement", timestamp: 2 });
	h.ctx.sessionManager = SessionManager.open(sessionFile);
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 1);
});

test("forking at an assistant response includes the reply but not later messages", async (t) => {
	const h = harness(t);
	h.source.appendMessage({ role: "user", content: "Review the file", timestamp: 1 });
	const reply = h.source.appendMessage(assistantMessage("No changes needed."));
	h.source.appendMessage({ role: "user", content: "Next question", timestamp: 3 });
	h.ui.custom.mock.mockImplementation(async () => reply);
	const launch = mockLaunch(t);
	await h.commands.get("fork-out")!.handler("tab", h.ctx);

	const [request] = launch.mock.calls[0].arguments;
	assert.equal(request.destination, "tab");
	h.ctx.sessionManager = SessionManager.open(launchedFile(request));
	assert.deepEqual(h.ctx.sessionManager.getEntries(), h.source.getBranch(reply));
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 0);
});

test("forking before the first prompt restores the draft without claiming shared history", async (t) => {
	const h = harness(t);
	const first = h.source.appendMessage({
		role: "user", content: [{ type: "text", text: "Part " }, { type: "text", text: "two" }], timestamp: 1,
	});
	h.ui.custom.mock.mockImplementation(async () => first);
	const launch = mockLaunch(t);
	await h.commands.get("fork-out")!.handler("", h.ctx);
	const request = launch.mock.calls[0].arguments[0];
	h.ctx.sessionManager = SessionManager.open(launchedFile(request));
	assert.deepEqual(h.ctx.sessionManager.getEntries(), []);
	h.ctx.mode = "rpc";
	await h.start();
	assert.equal(h.ui.setEditorText.mock.callCount(), 0);
	h.ctx.mode = "tui";
	await h.start();
	assert.deepEqual(h.ui.setEditorText.mock.calls[0].arguments, ["Part two"]);
	assert.equal(await h.forkNote(), undefined);
});

test("a fork note requires shared conversation, not just copied entries", async (t) => {
	const { source, forkNote } = harness(t);
	source.appendMessage({
		role: "bashExecution", command: "pwd", output: source.getCwd(), exitCode: 0, cancelled: false,
		truncated: false, excludeFromContext: true, timestamp: 1,
	});
	const first = source.appendMessage({ role: "user", content: "First", timestamp: 2 });
	assert.equal(await forkNote(), undefined);

	// The fork inherited only an excluded command. Its edited prompt is shared by the next clone.
	const fork = SessionManager.open(createBranch(getConversation(source), source.getEntry(first)!).save());
	fork.appendMessage({ role: "user", content: "Edited", timestamp: 3 });
	assert.equal(await forkNote(fork), undefined);

	const file = createBranch(getConversation(fork)).save();
	const clone = SessionManager.open(file);
	clone.appendCompaction("Summary", null, 500);
	const note = await forkNote(SessionManager.open(file));
	const timestamp = clone.getHeader()!.timestamp;
	assert.equal(note, `This session branched at ${timestamp}. Earlier history is shared with the parent session.`);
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

test("neither command opens a picker or creates a file for a setup-only session", async (t) => {
	const h = harness(t);
	h.source.appendModelChange("openai", "gpt-4o");
	h.source.appendThinkingLevelChange("high");
	const launch = mockLaunch(t);
	for (const name of ["clone-out", "fork-out"]) {
		await h.commands.get(name)!.handler("", h.ctx);
		assert.match(h.notifications.at(-1)!.message, /Send a message/);
	}
	assert.equal(h.ui.custom.mock.callCount(), 0);
	assert.equal(launch.mock.callCount(), 0);
	const dir = h.source.getSessionDir();
	assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], []);
});
