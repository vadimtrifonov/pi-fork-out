import assert from "node:assert/strict";
import childProcess, { type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { test, type TestContext } from "node:test";
import { windowsTerminal } from "../extensions/fork-out/terminals/windows-terminal.ts";

const request = {
	destination: "tab" as const, cwd: "project folder",
	argv: ["node.exe", "pi.js", "--session", "session path 'Ω & [brackets] $value.jsonl", "--system-prompt", "read; do not edit"],
};

function mockSpawn(t: TestContext, error?: Error) {
	const calls: { command: string; args: string[]; options: SpawnOptions }[] = [];
	const unref = t.mock.fn();
	t.mock.method(childProcess, "spawn", (command: string, args: string[], options: SpawnOptions) => {
		calls.push({ command, args, options });
		const child = Object.assign(new EventEmitter(), { unref });
		queueMicrotask(() => error ? child.emit("error", error) : child.emit("spawn"));
		return child;
	});
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	});
	return { calls, unref };
}

test("Windows Terminal launches each destination without inheriting multiplexer context", async (t) => {
	const previous = process.env;
	process.env = { ...previous, HERDR_ENV: "1", REX_BLOCK: "block:parent", REX_SERVER: "local" };
	t.after(() => { process.env = previous; });
	const { calls, unref } = mockSpawn(t);
	const destinations = [
		{ destination: "right", args: ["--window", "0", "split-pane", "--vertical"], windowsHide: true },
		{ destination: "down", args: ["--window", "0", "split-pane", "--horizontal"], windowsHide: true },
		{ destination: "tab", args: ["--window", "0", "new-tab"], windowsHide: true },
		{ destination: "window", args: ["--window", "new", "new-tab"], windowsHide: false },
	] as const;
	for (const { destination, args, windowsHide } of destinations) {
		await windowsTerminal.prepareLaunch({ ...request, destination })();
		const call = calls.at(-1)!;
		assert.equal(call.command, "wt.exe");
		assert.deepEqual(call.args, [
			...args, "--startingDirectory", request.cwd,
			...request.argv.slice(0, -1), "read\\; do not edit",
		]);
		assert.equal(call.options.windowsHide, windowsHide);
		assert.equal(call.options.detached, true);
		assert.equal(call.options.stdio, "ignore");
		assert.ok(Object.keys(call.options.env!).every((key) => !/^(HERDR|REX)_/i.test(key)));
		const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH")!;
		assert.equal(call.options.env![pathKey], process.env[pathKey]);
	}
	assert.equal(process.env.HERDR_ENV, "1", "Do not change the parent environment");
	assert.equal(process.env.REX_BLOCK, "block:parent");
	assert.equal(unref.mock.callCount(), destinations.length);
});

test("Windows Terminal reconstructs quoted, empty, and trailing-backslash arguments without swallowing restrictions", async (t) => {
	const { calls } = mockSpawn(t);
	const argv = [
		"node", "pi.js", "--append-system-prompt", 'Reply "yes or no"; only', "--system-prompt", "",
		"--skill", "C:\\My Skills\\", "--no-tools",
	];
	await windowsTerminal.prepareLaunch({ ...request, argv })();
	assert.deepEqual(calls[0].args.slice(-argv.length), [
		"node", "pi.js", "--append-system-prompt", 'Reply \\"yes or no\\"\\; only', "--system-prompt", '""',
		"--skill", "C:\\My Skills\\\\", "--no-tools",
	]);
	for (const value of ["%PATH%", "a%20b%20c"]) {
		assert.throws(() => windowsTerminal.prepareLaunch({ ...request, argv: [...argv, "--system-prompt", value] }), /Not launching Pi: Windows Terminal may expand/);
	}
	assert.equal(calls.length, 1);
});

test("Windows Terminal reports spawn failures", async (t) => {
	const { unref } = mockSpawn(t, new Error("spawn failed"));
	await assert.rejects(windowsTerminal.prepareLaunch(request)(), /spawn failed/);
	assert.equal(unref.mock.callCount(), 0);
});
