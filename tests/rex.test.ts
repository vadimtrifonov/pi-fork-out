import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, win32 } from "node:path";
import { test, type TestContext } from "node:test";
import { rex } from "../extensions/fork-out/terminals/rex.ts";
import { mockCli } from "./fixtures.ts";

const request = {
	destination: "right" as const, cwd: "project 'Ω & [brackets]",
	argv: ["node", "pi.js", "--session", "session 'Ω & $value.jsonl", "--no-tools"],
};

function mockRex(t: TestContext, { shell, stderr = "" }: { shell?: string; stderr?: string } = {}) {
	const previousPlatform = process.platform;
	Object.defineProperty(process, "platform", { value: shell ? "win32" : "linux" });
	const previous = process.env;
	process.env = { REX_BLOCK: "block:caller", REX_BIN_DIR: "Rex tools" };
	t.after(() => {
		Object.defineProperty(process, "platform", { value: previousPlatform });
		process.env = previous;
	});
	return mockCli(t, ([command]) => {
		if (stderr) return { error: new Error("command failed"), stderr };
		if (command === "block") return { stdout: JSON.stringify({ child: { path: shell } }) };
	});
}

test("Rex requests interactive shell setup for panes and tabs in the caller’s session", async (t) => {
	const calls = mockRex(t);
	for (const [destination, direction] of [["right", "right"], ["down", "below"], ["tab", undefined]] as const) {
		await rex.prepareLaunch({ ...request, destination })();
		assert.deepEqual(calls.at(-1), {
			command: join("Rex tools", "rex"),
			args: [
				"run", "--session", "block:caller",
				...(direction ? ["--block", "block:caller", "--split", direction] : []),
				"--cwd", request.cwd, "--interactive", "--",
				...request.argv,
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
		await rex.prepareLaunch({ ...request, destination: "tab" })();
		const [query, launch] = calls;
		assert.equal(calls.length, 2);
		assert.deepEqual(query.args, ["block", "call", "--session", "block:caller", "--block", "block:caller", "process"]);
		assert.deepEqual(launch.args.slice(0, -1), [
			"run", "--session", "block:caller", "--cwd", request.cwd, "--shell=none", "--", shell, "-NoLogo", "-Command",
		]);
		assert.ok(!launch.args.join(" ").includes("not-for-rex"));
	});

	test(`Rex keeps startup and Pi failures visible in constrained ${name}`, { skip: process.platform !== "win32" }, async (t) => {
		const env = process.env;
		const calls = mockRex(t, { shell });
		const argv = [process.execPath, "-e", "process.exit(17)"];
		for (const [cwd, status] of [[join(process.cwd(), "missing-directory"), 1], [process.cwd(), 17]] as const) {
			await rex.prepareLaunch({ ...request, cwd, argv })();
			const script = "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'; function pause { 'paused' }; "
				+ calls.at(-1)!.args.at(-1);
			const result = spawnSync(win32.basename(shell), ["-NoProfile", "-Command", script], { env, encoding: "utf8", timeout: 10_000 });
			if ((result.error as NodeJS.ErrnoException)?.code === "ENOENT") return t.skip("not installed");
			assert.equal(result.status, status, result.stderr);
			assert.match(result.stdout, /paused/);
		}
	});
}

test("Rex on Windows starts Pi directly from a pane that does not run PowerShell", async (t) => {
	const calls = mockRex(t, { shell: "C:\\Windows\\System32\\cmd.exe" });
	await rex.prepareLaunch(request)();
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[1].args.slice(-2 - request.argv.length), [
		"--interactive", "--", ...request.argv,
	]);
});

test("Rex never falls back to the focused pane or retries a failed launch", async (t) => {
	const block = "block:00000000-0000-0000-0000-000000000000";
	const message = `session target "${block}" not found: no open block has ID "${block}"`;
	const calls = mockRex(t, { stderr: `Error: ${message}\n` });
	delete process.env.REX_BLOCK;
	assert.throws(() => rex.prepareLaunch(request), /caller context/);
	assert.equal(calls.length, 0);

	process.env.REX_BLOCK = block;
	delete process.env.REX_BIN_DIR;
	await assert.rejects(rex.prepareLaunch({ ...request, destination: "tab" })(), { message });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].command, "rex");
});
