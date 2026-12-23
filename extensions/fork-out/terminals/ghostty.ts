import { runCli } from "./cli.ts";
import type { TerminalAdapter } from "./index.ts";
import { checkInput, quoteShell } from "./shell-input.ts";

// Pass data as argv, never interpolate it into AppleScript source.
const script = `on run argv
	tell application "Ghostty"
		set destination to item 1 of argv
		set launchConfiguration to new surface configuration
		set initial working directory of launchConfiguration to item 2 of argv
		if destination is "window" then
			set newWindow to new window with configuration launchConfiguration
			set newTerminal to focused terminal of selected tab of newWindow
		else
			set targetWindow to front window
			if targetWindow is missing value then error "Ghostty has no window to split or add a tab to"
			if destination is "tab" then
				set newTab to new tab in targetWindow with configuration launchConfiguration
				set newTerminal to focused terminal of newTab
			else
				set targetTerminal to focused terminal of selected tab of targetWindow
				if targetTerminal is missing value then error "Ghostty has no focused terminal to split"
				if destination is "right" then
					set newTerminal to split targetTerminal direction right with configuration launchConfiguration
				else
					set newTerminal to split targetTerminal direction down with configuration launchConfiguration
				end if
			end if
		end if
		-- Native initial input corrupts non-ASCII text in Ghostty 1.3.1; input text preserves UTF-8.
		input text (item 3 of argv) to newTerminal
		send key "enter" to newTerminal
	end tell
end run`;

export const ghostty: TerminalAdapter = {
	isCurrent: (env, platform) => platform === "darwin" && env.TERM_PROGRAM === "ghostty",
	prepareLaunch({ argv, cwd, destination }) {
		// Startup files may change directories; restore the launch cwd before starting Pi.
		const input = `cd -- ${quoteShell(cwd)} && ${argv.map(quoteShell).join(" ")}`;
		checkInput("Ghostty", input, "darwin");
		return async () => {
			await runCli("/usr/bin/osascript", ["-e", script, destination, cwd, input]).catch((error: Error) => {
				throw new Error(`Ghostty: ${error.message}\nRequires Ghostty 1.3+ with AppleScript enabled and macOS Automation permission.`);
			});
		};
	},
};
