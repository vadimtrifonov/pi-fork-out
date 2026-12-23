import { execFile } from "node:child_process";
import { join, win32 } from "node:path";
import type { TerminalAdapter } from "./index.ts";
import { getPiInvocation, quotePowerShell } from "./pi-command.ts";

function run(cli: string, args: string[]): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		execFile(cli, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 }, (error, stdout, stderr) => {
			if (!error) return resolve(stdout);
			const message = stderr.trim().replace(/^Error:\s*/, "") || error.message;
			reject(new Error(message));
		});
	});
}

export const rex: TerminalAdapter = {
	isCurrent: (env) => Boolean(env.REX_BLOCK),
	async launch({ sessionFile, cwd, destination }) {
		const block = process.env.REX_BLOCK;
		if (!block) throw new Error("Rex caller context is missing; run inside a Rex pane");

		// --session follows the block if it moves. Without it, a stale ID can send a tab to the only open session.
		const args = ["run", "--session", block];
		if (destination !== "tab") {
			args.push("--block", block, "--split", destination === "down" ? "below" : "right");
		}
		args.push("--cwd", cwd);
		const cli = process.env.REX_BIN_DIR ? join(process.env.REX_BIN_DIR, "rex") : "rex";
		const pi = [...getPiInvocation(), "--session", sessionFile];

		// TODO(rex-win32): Remove this block when `rex run --interactive` loads the caller's
		// PowerShell profile on Windows. Rex 1.1.0-preview.1 starts the command directly.
		if (process.platform === "win32") {
			const info = await run(cli, ["block", "call", "--session", block, "--block", block, "process"]);
			const shell = JSON.parse(info).child?.path;
			if (shell && win32.isAbsolute(shell) && /^(pwsh|powershell)\.exe$/i.test(win32.basename(shell))) {
				// Rex keeps a failed pane only when its command fails at once, and a profile takes longer to load.
				// The pause keeps Pi's error on screen.
				const script = `Set-Location -LiteralPath ${quotePowerShell(cwd)} -ErrorAction Stop; `
					+ `& ${pi.map(quotePowerShell).join(" ")}; if (-not $?) { pause }; exit $LASTEXITCODE`;
				await run(cli, [...args, "--shell=none", "--", shell, "-NoLogo", "-Command", script]);
				return;
			}
		}
		await run(cli, [...args, "--interactive", "--", ...pi]);
	},
};
