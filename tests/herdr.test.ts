import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { herdr } from "../extensions/fork-out/terminals/herdr.ts";
import { mockCli, type CliReply } from "./fixtures.ts";

const result = (value: unknown): CliReply => ({ stdout: JSON.stringify({ result: value }) });
const paneCreated = result({ type: "pane_info", pane: { pane_id: "w2:p2" } });
const request = {
	destination: "right" as const, cwd: "project 'Ω & [brackets] $value",
	argv: ["node", "pi.js", "--session", "session \\'Ω & [brackets] $value.jsonl", "--no-tools"],
};

function mockHerdr(t: TestContext, replies: CliReply[], platform: NodeJS.Platform = "linux") {
	const previous = process.env;
	process.env = {
		...previous, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_WORKSPACE_ID: "stale-workspace", HERDR_BIN_PATH: "/tools/herdr binary",
	};
	const original = process.platform;
	Object.defineProperty(process, "platform", { value: platform });
	t.after(() => {
		process.env = previous;
		Object.defineProperty(process, "platform", { value: original });
	});
	return mockCli(t, () => replies.shift());
}

test("Herdr creates focused panes and tabs in the caller's context and types the Pi command into them", async (t) => {
	for (const destination of ["right", "down", "tab"] as const) {
		await t.test(destination, async (t) => {
			const isPane = destination !== "tab";
			const replies = isPane ? [paneCreated] : [
				result({ type: "pane_info", pane: { workspace_id: "w2" } }),
				result({ type: "tab_created", root_pane: { pane_id: "w2:p2" } }),
			];
			const calls = mockHerdr(t, replies);
			await herdr.prepareLaunch({ ...request, destination })();
			assert.ok(calls.every(({ command }) => command === "/tools/herdr binary"));
			const creation = isPane ? [
				["pane", "split", "--current", "--direction", destination, "--cwd", request.cwd, "--focus"],
			] : [
				["pane", "current", "--current"],
				["tab", "create", "--workspace", "w2", "--cwd", request.cwd, "--focus"],
			];
			assert.deepEqual(calls.slice(0, -1).map(({ args }) => args), creation);
			assert.deepEqual(calls.at(-1)!.args, [
				"pane", "run", "w2:p2", "'node' 'pi.js' '--session' 'session '\\\\''\\''Ω & [brackets] $value.jsonl' '--no-tools'",
			]);
			assert.equal(calls.length, creation.length + 1);
		});
	}
});

test("Windows PowerShell and pwsh preserve native arguments before restrictions", { skip: process.platform !== "win32" }, async (t) => {
	const calls = mockHerdr(t, [paneCreated], "win32");
	const flags = [
		"--session", "it's ‘O’Brien‚ ‛$value $(exit 9).jsonl", "--append-system-prompt", 'Reply "yes or no" only',
		"--system-prompt", "", "--skill", "C:\\My Skills\\", "--no-tools",
	];
	const cwd = mkdtempSync(join(tmpdir(), "pi-herdr-[test]-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const argv = [process.execPath, "-e", "console.log(JSON.stringify([process.cwd(), ...process.argv.slice(1)]))", "--", ...flags];
	await herdr.prepareLaunch({ ...request, argv, cwd })();
	const command = calls.at(-1)!.args[3];
	for (const shell of ["powershell.exe", "pwsh.exe"]) {
		await t.test(shell, (t) => {
			try {
				const out = execFileSync(shell, ["-NoProfile", "-Command", command], { encoding: "utf8" });
				assert.deepEqual(JSON.parse(out), [cwd, ...flags]);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return t.skip("not installed");
				throw error;
			}
		});
	}
});

for (const [platform, limit] of [["darwin", 1023], ["linux", 4095]] as const) {
	test(`Herdr checks the ${platform} byte limit before opening a pane`, async (t) => {
		const calls = mockHerdr(t, [paneCreated], platform);
		const padding = limit - Buffer.byteLength("'pi' '--system-prompt' 'Ω'");
		const argv = ["pi", "--system-prompt", "Ω" + "x".repeat(padding)];
		await herdr.prepareLaunch({ ...request, argv })();
		argv[2] += "x";
		assert.throws(() => herdr.prepareLaunch({ ...request, argv }), /terminal input limit/);
		assert.equal(calls.length, 2, "Oversized input must not create another pane");
	});
}

test("Herdr does not type a command without a new pane ID", async (t) => {
	const calls = mockHerdr(t, [result({ type: "pane_info", pane: {} })]);
	await assert.rejects(herdr.prepareLaunch(request)(), /missing new pane_id/);
	assert.equal(calls.length, 1);
});

test("Herdr reports CLI failures without retrying", async (t) => {
	for (const stage of ["create", "run"] as const) {
		await t.test(stage, async (t) => {
			const before = stage === "create" ? [] : [paneCreated];
			const calls = mockHerdr(t, [...before, {
				stdout: "", stderr: JSON.stringify({ error: { code: "timeout", message: "server timed out" } }),
				error: new Error("command failed"),
			}]);
			await assert.rejects(herdr.prepareLaunch(request)(), { message: "server timed out" });
			assert.equal(calls.length, before.length + 1);
		});
	}
	for (const [reply, message] of [
		[{ stdout: "", stderr: " herdr: cannot connect\n", error: new Error("command failed") }, "herdr: cannot connect"],
		[{ stdout: "", error: new Error("spawn herdr ENOENT") }, "spawn herdr ENOENT"],
	] as const) {
		await t.test(message, async (t) => {
			mockHerdr(t, [reply]);
			await assert.rejects(herdr.prepareLaunch(request)(), { message });
		});
	}
});

test("Herdr checks caller context and launch arguments before any call, and falls back to the CLI on PATH", async (t) => {
	const calls = mockHerdr(t, [paneCreated]);
	for (const invalid of ["session\n.jsonl", "session\x7f.jsonl"]) {
		assert.throws(() => herdr.prepareLaunch({ ...request, argv: [...request.argv, "-e", invalid] }), /control characters/);
	}
	delete process.env.HERDR_PANE_ID;
	assert.throws(() => herdr.prepareLaunch(request), /caller context/);
	assert.equal(calls.length, 0);
	process.env.HERDR_PANE_ID = "w1:p1";
	delete process.env.HERDR_BIN_PATH;
	await herdr.prepareLaunch(request)();
	assert.ok(calls.every(({ command }) => command === "herdr"));
});
