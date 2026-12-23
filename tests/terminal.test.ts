import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveTarget } from "../extensions/fork-out/terminals/index.ts";
import { ghostty } from "../extensions/fork-out/terminals/ghostty.ts";
import { herdr } from "../extensions/fork-out/terminals/herdr.ts";
import { rex } from "../extensions/fork-out/terminals/rex.ts";
import { windowsTerminal } from "../extensions/fork-out/terminals/windows-terminal.ts";

const outer = { WT_SESSION: "inherited", TERM_PROGRAM: "ghostty" };
const herdrEnv = { ...outer, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" };
const rexEnv = { ...outer, REX_BLOCK: "block:caller" };

for (const [name, adapter, env] of [["Herdr", herdr, herdrEnv], ["Rex", rex, rexEnv]] as const) {
	test(`${name} supports Windows, macOS, and Linux ahead of inherited terminal markers`, () => {
		for (const platform of ["win32", "darwin", "linux"] as const) {
			assert.deepEqual(resolveTarget(" ", platform, env), { adapter, destination: "right" });
			for (const destination of ["right", "down", "tab"]) {
				assert.deepEqual(resolveTarget(` ${destination.toUpperCase()} `, platform, env), { adapter, destination });
			}
		}
	});
}

test("Rex connection settings alone do not identify a pane", () => {
	assert.throws(() => resolveTarget("tab", "linux", { REX_SERVER: "local", REX_BIN_DIR: "/bin" }), /inside Herdr or Rex/);
});

test("unsupported destinations are rejected", () => {
	for (const argument of ["windw", "pane", "left", "up", "right down"]) {
		assert.throws(() => resolveTarget(argument, "win32", herdrEnv));
	}
});

test("invalid destinations report the choices before terminal detection", () => {
	assert.throws(() => resolveTarget("windw", "win32", {}), /right.*down.*tab.*window/);
});

test("window opens the platform terminal, including from inside a multiplexer", () => {
	for (const env of [herdrEnv, rexEnv, { HERDR_ENV: "1" }, { WT_SESSION: "parent" }, {}]) {
		assert.deepEqual(resolveTarget(" WINDOW ", "win32", env), { adapter: windowsTerminal, destination: "window" });
		assert.deepEqual(resolveTarget(" WINDOW ", "darwin", env), { adapter: ghostty, destination: "window" });
	}
	assert.throws(() => resolveTarget("window", "linux", herdrEnv), /requires Ghostty on macOS or Windows Terminal on Windows/);
});

test("Ghostty panes and tabs require macOS and the current terminal marker", () => {
	for (const destination of ["", "right", "down", "tab"]) {
		assert.deepEqual(resolveTarget(destination, "darwin", { TERM_PROGRAM: "ghostty" }), {
			adapter: ghostty, destination: destination || "right",
		});
	}
	for (const platform of ["win32", "linux"] as const) {
		assert.throws(() => resolveTarget("tab", platform, { TERM_PROGRAM: "ghostty" }), /inside Herdr/);
	}
	assert.throws(() => resolveTarget("tab", "darwin", {
		TERM_PROGRAM: "another-terminal", GHOSTTY_RESOURCES_DIR: "/inherited/resources", GHOSTTY_BIN_DIR: "/inherited/bin",
	}), /inside Herdr, Rex, or Ghostty/);
});

test("Windows Terminal is detected only on Windows", () => {
	assert.deepEqual(resolveTarget("", "win32", { WT_SESSION: "parent" }), { adapter: windowsTerminal, destination: "right" });
	for (const destination of ["right", "down", "tab"]) {
		assert.deepEqual(resolveTarget(destination, "win32", { WT_SESSION: "parent" }), { adapter: windowsTerminal, destination });
	}
	assert.throws(() => resolveTarget("tab", "win32", {}), /inside Herdr, Rex, or Windows Terminal/);
	for (const platform of ["darwin", "linux"] as const) {
		assert.throws(() => resolveTarget("tab", platform, {}), /inside Herdr/);
		assert.throws(() => resolveTarget("tab", platform, { WT_SESSION: "inherited" }), /inside Herdr/);
	}
});
