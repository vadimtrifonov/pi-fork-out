import { spawn } from "node:child_process";
import type { TerminalAdapter } from "./index.ts";
import { quoteWindowsArgument } from "./windows-command.ts";

function wtArgument(value: string) {
	// wt joins the child arguments and adds its own outer quotes only around values containing spaces.
	const quoted = quoteWindowsArgument(value);
	return value.includes(" ") ? quoted.slice(1, -1) : quoted;
}

export const windowsTerminal: TerminalAdapter = {
	isCurrent: (env, platform) => platform === "win32" && Boolean(env.WT_SESSION),
	prepareLaunch({ argv, cwd, destination }) {
		const action = destination === "right" ? ["split-pane", "--vertical"]
			: destination === "down" ? ["split-pane", "--horizontal"] : ["new-tab"];
		const window = destination === "window" ? "new" : "0";
		// Even quoted %...% pairs can expand, and the target window may have a different environment.
		if ([cwd, ...argv].some(value => /%[^%]+%/.test(value))) {
			throw new Error("Not launching Pi: Windows Terminal may expand %...% in a path or argument.");
		}
		// wt parses semicolons as command separators even inside quoted arguments.
		const args = ["--window", window, ...action, "--startingDirectory", cwd, ...argv.map(wtArgument)]
			.map(arg => arg.replaceAll(";", "\\;"));
		return () => new Promise<void>((resolve, reject) => {
			const child = spawn("wt.exe", args, {
				detached: true,
				stdio: "ignore",
				// A separate terminal must not target the parent multiplexer’s pane.
				env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(HERDR|REX)_/i.test(key))),
				// SW_HIDE also hides a newly created Terminal window.
				windowsHide: destination !== "window",
			});
			child.once("error", reject);
			child.once("spawn", () => {
				child.unref();
				resolve();
			});
		});
	},
};
