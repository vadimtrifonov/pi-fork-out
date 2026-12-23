import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ghostty } from "../extensions/fork-out/terminals/ghostty.ts";
import { mockCli } from "./fixtures.ts";

const request = {
	destination: "right" as const, cwd: "project 'Ω & [brackets] $value",
	argv: ["node", "pi.js", "--session", "session 'Ω & [brackets] $value.jsonl", "--no-tools"],
};

test("Ghostty passes the destination, cwd, and shell input as data to a single AppleScript", async (t) => {
	const calls = mockCli(t);
	await ghostty.prepareLaunch({ ...request, destination: "window" })();
	assert.equal(calls.length, 1);
	const [{ command, args }] = calls;
	assert.equal(command, "/usr/bin/osascript");
	assert.equal(args[0], "-e");
	assert.ok(!args[1].includes(request.cwd) && !args[1].includes(request.argv[3]));
	assert.deepEqual(args.slice(2, 4), ["window", request.cwd]);
	assert.match(args[4], /--no-tools/);
});

test("Ghostty startup command restores cwd and quotes literal arguments in bash and zsh", { skip: process.platform === "win32" }, async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-fork-out-ghostty-"));
	const cwd = join(dir, "project 'Ω 中文 😀 & [brackets] $value");
	mkdirSync(cwd);
	const entry = join(dir, "pi ' Ω $entry.cjs");
	writeFileSync(entry, "console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));");
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const calls = mockCli(t);
	const sessionFile = join(cwd, 'session "\\ \' ; $(exit 9) `exit 8` !literal.jsonl');
	const argv = [process.execPath, entry, "--session", sessionFile, "-e", "path ' & Ω", "--no-tools"];
	await ghostty.prepareLaunch({ ...request, cwd, argv })();
	for (const shell of ["/bin/bash", "/bin/zsh"]) {
		await t.test(shell, { skip: !existsSync(shell) }, () => {
			// Check shell syntax only; native input delivery requires a live Ghostty test.
			const flags = shell.endsWith("bash") ? ["--noprofile", "--norc", "-c"] : ["-f", "-c"];
			const actual = JSON.parse(execFileSync(shell, [...flags, calls[0].args[4]], { cwd: dir, encoding: "utf8" }));
			assert.deepEqual(actual, { args: argv.slice(2), cwd: execFileSync("/bin/pwd", ["-P"], { cwd, encoding: "utf8" }).trim() });
		});
	}
});

test("Ghostty suggests using a file for multiline prompts before creating a terminal", () => {
	assert.throws(() => ghostty.prepareLaunch({ ...request, argv: ["pi", "--system-prompt", "two\nlines"] }),
		/Ghostty: .*control characters.*file paths/);
});

test("Ghostty reports AppleScript errors and the permission required without retrying", async (t) => {
	const calls = mockCli(t, () => ({ error: new Error("osascript failed"), stderr: "Ghostty scripting is disabled (-1708)" }));
	await assert.rejects(ghostty.prepareLaunch(request)(), /Ghostty scripting is disabled \(-1708\)[\s\S]*Automation permission/);
	assert.equal(calls.length, 1);
});
