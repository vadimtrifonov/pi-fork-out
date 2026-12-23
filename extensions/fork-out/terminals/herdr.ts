import { runCli } from "./cli.ts";
import type { TerminalAdapter } from "./index.ts";
import { checkInput, quoteShell } from "./shell-input.ts";
import { powerShellStart } from "./windows-command.ts";

type HerdrResult = {
	pane?: { pane_id?: string; workspace_id?: string };
	root_pane?: { pane_id?: string };
};

function run(args: string[]) {
	return runCli(process.env.HERDR_BIN_PATH || "herdr", args, 45_000).catch((error: Error) => {
		let detail;
		try {
			detail = JSON.parse(error.message)?.error?.message;
		} catch { /* Herdr also reports plain-text errors. */ }
		throw typeof detail === "string" && detail ? new Error(detail) : error;
	});
}

async function query(args: string[]): Promise<HerdrResult> {
	return JSON.parse(await run(args)).result;
}

export const herdr: TerminalAdapter = {
	isCurrent: (env) => env.HERDR_ENV === "1",
	prepareLaunch({ argv, cwd, destination }) {
		// Without a caller ID, --current can target an unrelated focused pane.
		if (!process.env.HERDR_PANE_ID) {
			throw new Error("Herdr caller context is missing; run inside a Herdr pane");
		}
		const command = process.platform === "win32"
			? `${powerShellStart(argv, cwd)} | Wait-Process`
			: argv.map(quoteShell).join(" ");
		checkInput("Herdr", command, process.platform);

		return async () => {
			const isPane = destination === "right" || destination === "down";
			let created: HerdrResult;
			if (isPane) {
				created = await query(["pane", "split", "--current", "--direction", destination, "--cwd", cwd, "--focus"]);
			} else {
				// Resolve live caller context: inherited workspace IDs can be stale after a pane move.
				const current = await query(["pane", "current", "--current"]);
				const workspace = current.pane?.workspace_id;
				if (!workspace) throw new Error("Invalid Herdr response: missing caller workspace_id");
				created = await query(["tab", "create", "--workspace", workspace, "--cwd", cwd, "--focus"]);
			}
			const paneId = (isPane ? created.pane : created.root_pane)?.pane_id;
			if (!paneId) throw new Error("Invalid Herdr response: missing new pane_id");

			// `agent start` requires a name; a typed command leaves the fork unnamed, like a Pi started by hand.
			await run(["pane", "run", paneId, command]);
		};
	},
};
