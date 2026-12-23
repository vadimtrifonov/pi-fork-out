import assert from "node:assert/strict";
import { test } from "node:test";
import { completeDestination, resolveTarget } from "../extensions/fork-out/terminals/index.ts";
import { ghostty } from "../extensions/fork-out/terminals/ghostty.ts";
import { herdr } from "../extensions/fork-out/terminals/herdr.ts";
import { rex } from "../extensions/fork-out/terminals/rex.ts";
import { windowsTerminal } from "../extensions/fork-out/terminals/windows-terminal.ts";

const outer = { WT_SESSION: "inherited", TERM_PROGRAM: "ghostty" };

test("panes and tabs belong to the multiplexer, windows to the platform terminal", () => {
	for (const [platform, terminal] of [["win32", windowsTerminal], ["darwin", ghostty], ["linux", undefined]] as const) {
		const choices = completeDestination("", platform)!.map(({ value }) => value);
		assert.deepEqual(choices, terminal ? ["right", "down", "tab", "window"] : ["right", "down", "tab"]);
		for (const [adapter, env] of [[herdr, { ...outer, HERDR_ENV: "1" }], [rex, { ...outer, REX_BLOCK: "block:caller" }]] as const) {
			for (const choice of choices) {
				const target = resolveTarget(` ${choice.toUpperCase()} `, platform, env);
				assert.equal(target.adapter, choice === "window" ? terminal : adapter);
				assert.equal(target.destination, choice);
			}
		}
		if (terminal) {
			assert.equal(resolveTarget("", platform, outer).adapter, terminal);
			assert.equal(resolveTarget("window", platform, {}).adapter, terminal);
		} else {
			assert.throws(() => resolveTarget("window", platform, outer), /requires Ghostty/);
			assert.throws(() => resolveTarget("tab", platform, outer), /inside Herdr or Rex/);
		}
	}
});

test("connection and resource settings do not identify the caller's pane", () => {
	assert.throws(() => resolveTarget("tab", "linux", { REX_SERVER: "local", REX_BIN_DIR: "/bin" }), /inside Herdr or Rex/);
	assert.throws(() => resolveTarget("tab", "darwin", { TERM_PROGRAM: "other", GHOSTTY_RESOURCES_DIR: "/inherited" }), /inside Herdr/);
	assert.throws(() => resolveTarget("tab", "win32", { TERM_PROGRAM: "ghostty" }), /inside Herdr/);
});

test("invalid destinations report the available choices before terminal detection", () => {
	assert.throws(() => resolveTarget("right down", "win32", {}), /right.*down.*tab.*window/);
	assert.throws(() => resolveTarget("left", "linux", {}), /right.*down.*tab \(default: right\)/);
});
