import { join, win32 } from "node:path";
import { runCli } from "./cli.ts";
import type { TerminalAdapter } from "./index.ts";
import { powerShellStart } from "./windows-command.ts";

export const rex: TerminalAdapter = {
	isCurrent: (env) => Boolean(env.REX_BLOCK),
	prepareLaunch({ argv, cwd, destination }) {
		const block = process.env.REX_BLOCK;
		if (!block) throw new Error("Rex caller context is missing; run inside a Rex pane");

		// --session follows the block if it moves. Without it, a stale ID can send a tab to the only open session.
		const args = ["run", "--session", block];
		if (destination !== "tab") {
			args.push("--block", block, "--split", destination === "down" ? "below" : "right");
		}
		args.push("--cwd", cwd);
		const cli = process.env.REX_BIN_DIR ? join(process.env.REX_BIN_DIR, "rex") : "rex";

		return async () => {
			// TODO(rex-win32): Remove this block when `rex run --interactive` loads the caller's
			// PowerShell profile on Windows. Rex 1.1.0-preview.1 starts the command directly.
			if (process.platform === "win32") {
				const info = await runCli(cli, ["block", "call", "--session", block, "--block", block, "process"]);
				const shell = JSON.parse(info).child?.path;
				if (shell && win32.isAbsolute(shell) && /^(pwsh|powershell)\.exe$/i.test(win32.basename(shell))) {
					// After a slow profile, Rex closes even a failed pane. Pause on both launch and Pi errors.
					const script = "$ErrorActionPreference = 'Stop'; trap { $_; pause; exit 1 }; "
						+ `$p = ${powerShellStart(argv, cwd)}; Wait-Process -InputObject $p; `
						+ "if ($p.ExitCode) { pause }; exit $p.ExitCode";
					await runCli(cli, [...args, "--shell=none", "--", shell, "-NoLogo", "-Command", script]);
					return;
				}
			}
			await runCli(cli, [...args, "--interactive", "--", ...argv]);
		};
	},
};
