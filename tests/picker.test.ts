import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { initTheme, SessionManager, type ExtensionCommandContext, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import { setKeybindings, type Component, type Focusable, type TUI } from "@earendil-works/pi-tui";
import { selectForkEntry } from "../extensions/fork-out/picker.ts";
import { assistantMessage } from "./fixtures.ts";

initTheme("dark", false);
// Pi's application bindings are not exported as a runtime value at the package root.
const { KeybindingsManager: PiKeybindingsManager } = await import(
	new URL("./core/keybindings.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href
) as { KeybindingsManager: new () => KeybindingsManager };
const keybindings = new PiKeybindingsManager();
setKeybindings(keybindings);

function picker(source: SessionManager) {
	const tui = { terminal: { rows: 24 }, requestRender() {} } as TUI;
	const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Theme;
	let component!: Component & Focusable;
	const ctx = {
		sessionManager: source,
		ui: {
			custom(factory: Parameters<ExtensionCommandContext["ui"]["custom"]>[0]) {
				return new Promise((done) => {
					component = factory(tui, theme, keybindings, done) as Component & Focusable;
				});
			},
		},
	} as unknown as ExtensionCommandContext;
	const selection = selectForkEntry(ctx, source.getBranch());
	component.focused = true;
	return {
		selection,
		input: (data: string) => component.handleInput!(data),
		render: () => component.render(80).map(stripVTControlCharacters).join("\n"),
	};
}

test("the picker shows each message once and searches only the active branch, even with all entries visible", async () => {
	const source = SessionManager.inMemory();
	const first = source.appendMessage({ role: "user", content: "First prompt", timestamp: 1 });
	source.appendMessage(assistantMessage("Abandoned reply"));
	source.branch(first);
	source.appendMessage({ role: "toolResult", toolName: "read", toolCallId: "1", content: [], isError: false, timestamp: 2 });
	const reply = source.appendMessage(assistantMessage("Selected reply"));
	source.appendMessage({ role: "user", content: "Follow-up", timestamp: 3 });

	const h = picker(source);
	assert.equal(h.render().match(/Follow-up/g)?.length, 1);
	assert.doesNotMatch(h.render(), /read|Abandoned/);
	h.input("\x01"); // Pi's show-all filter.
	assert.match(h.render(), /read/);
	assert.doesNotMatch(h.render(), /Abandoned/);
	for (const char of "reply") h.input(char);
	assert.match(h.render(), /Type to search: reply/);
	h.input("\r");
	assert.equal(await h.selection, source.getEntry(reply));
});

test("Ctrl+C cancels the fork even during search", async () => {
	const source = SessionManager.inMemory();
	source.appendMessage({ role: "user", content: "Prompt", timestamp: 1 });
	const h = picker(source);
	h.input("p");
	h.input("\x03");
	assert.equal(await h.selection, undefined);
});
