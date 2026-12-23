import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { getPiInvocation } from "../extensions/fork-out/pi-command.ts";

test("Pi resumes with restrictions, resources, and extension flags but not the original prompt or API key", (t) => {
	const previous = process.argv;
	const env = process.env;
	t.after(() => { process.argv = previous; process.env = env; });
	const agent = resolve("agent profile");
	const file = resolve("custom storage", "branch.jsonl");
	const project = resolve("another project");
	const flags = ["--no-tools", "-na", "--no-mcp", "-ne", "-e", "./local.ts", "--append-system-prompt", "instructions.md"];
	process.env = { ...env, PI_CODING_AGENT_DIR: agent };
	process.argv = [
		...previous.slice(0, 2), "--agent-dir", "agent profile", "--session", "old.jsonl", "--session-dir", "custom storage",
		"--api-key", "secret", "--offline", "--verbose", ...flags,
		"--scope", "private folder", "--rule=--read-only", "--read-only", "@input.txt", "original", "--", "--approve",
	];

	const invocation = getPiInvocation(project, file);
	assert.equal(invocation.cwd, process.cwd(), "relative CLI resources must not be resolved in another project");
	assert.deepEqual(invocation.argv, [
		process.execPath, resolve(previous[1]), "--agent-dir", agent, "--session-dir", dirname(file), "--session", file,
		...flags, "--offline", "--scope=private folder", "--rule=--read-only", "--read-only",
	]);
});

test("without resume flags Pi starts in the project, and a missing CLI fails before dispatch", (t) => {
	const previous = process.argv;
	t.after(() => { process.argv = previous; });
	process.argv = previous.slice(0, 2);
	const project = resolve("project");
	const file = resolve("branch.jsonl");
	assert.equal(getPiInvocation(project, file).cwd, project);
	process.argv.pop();
	assert.throws(() => getPiInvocation(project, file), /entrypoint is no longer available/);
});
