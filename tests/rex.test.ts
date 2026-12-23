import assert from "node:assert/strict";
import childProcess, { type ExecFileOptions } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { rex } from "../extensions/fork-out/terminals/rex.ts";

const request = { destination: "right" as const, cwd: "project 'Ω & [brackets]", sessionFile: "session 'Ω & $value.jsonl" };

function mockRex(t: TestContext, { shell, stderr = "" }: { shell?: string; stderr?: string } = {}) {
	const previousPlatform = process.platform;
	Object.defineProperty(process, "platform", { value: shell ? "win32" : "linux" });
	const previous = process.env;
	process.env = { REX_BLOCK: "block:caller", REX_BIN_DIR: "Rex tools" };
	const calls: { command: string; args: string[] }[] = [];
	t.mock.method(childProcess, "execFile", (
		command: string, args: string[], options: ExecFileOptions,
		callback: (error: Error | null, stdout: string, stderr: string) => void,
	) => {
		calls.push({ command, args });
		assert.equal(options.shell, undefined);
		assert.equal(options.windowsHide, true);
		assert.ok(options.timeout);
		const stdout = args[0] === "block" ? JSON.stringify({ child: { path: shell } }) : "";
		queueMicrotask(() => callback(stderr ? new Error("command failed") : null, stdout, stderr));
	});
	syncBuiltinESMExports();
	t.after(() => {
		Object.defineProperty(process, "platform", { value: previousPlatform });
		process.env = previous;
		t.mock.restoreAll();
		syncBuiltinESMExports();
	});
	return calls;
}

test("Rex requests interactive shell setup for panes and tabs in the caller’s session", async (t) => {
	const calls = mockRex(t);
	for (const [destination, direction] of [["right", "right"], ["down", "below"], ["tab", undefined]] as const) {
		await rex.launch({ ...request, destination });
		assert.deepEqual(calls.at(-1), {
			command: join("Rex tools", "rex"),
			args: [
				"run", "--session", "block:caller",
				...(direction ? ["--block", "block:caller", "--split", direction] : []),
				"--cwd", request.cwd, "--interactive", "--",
				process.execPath, resolve(process.argv[1]), "--session", request.sessionFile,
			],
		});
	}
	assert.equal(calls.length, 3);
});

// TODO(rex-win32): Remove the Windows tests and mockRex's shell option with the workaround in rex.ts.
for (const [name, shell] of [
	["PowerShell 7", "C:\\Program Files\\PowerShell\\7\\pwsh.exe"],
	["Windows PowerShell 5.1", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"],
]) {
	test(`Rex on Windows loads the caller's ${name} profile without forwarding its environment`, async (t) => {
		const calls = mockRex(t, { shell });
		process.env.CONTEXT7_API_KEY = "not-for-rex";
		await rex.launch({ ...request, destination: "tab", sessionFile: "O’Brien's $(exit 9).jsonl" });
		assert.deepEqual(calls.map(call => call.args), [
			["block", "call", "--session", "block:caller", "--block", "block:caller", "process"],
			[
				"run", "--session", "block:caller", "--cwd", request.cwd, "--shell=none", "--", shell, "-NoLogo", "-Command",
				"Set-Location -LiteralPath 'project ''Ω & [brackets]' -ErrorAction Stop; "
					+ `& '${process.execPath}' '${resolve(process.argv[1])}' '--session' 'O’’Brien''s $(exit 9).jsonl'; `
					+ "if (-not $?) { pause }; exit $LASTEXITCODE",
			],
		]);
	});
}

test("Rex on Windows starts Pi directly from a pane that does not run PowerShell", async (t) => {
	const calls = mockRex(t, { shell: "C:\\Windows\\System32\\cmd.exe" });
	await rex.launch(request);
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[1].args.slice(-6), [
		"--interactive", "--", process.execPath, resolve(process.argv[1]), "--session", request.sessionFile,
	]);
});

test("Rex never falls back to the focused pane or retries a failed launch", async (t) => {
	const block = "block:00000000-0000-0000-0000-000000000000";
	const message = `session target "${block}" not found: no open block has ID "${block}"`;
	const calls = mockRex(t, { stderr: `Error: ${message}\n` });
	delete process.env.REX_BLOCK;
	await assert.rejects(rex.launch(request), /caller context/);
	assert.equal(calls.length, 0);

	process.env.REX_BLOCK = block;
	delete process.env.REX_BIN_DIR;
	await assert.rejects(rex.launch({ ...request, destination: "tab" }), { message });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].command, "rex");
});
