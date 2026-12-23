import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getAgentDir, parseArgs } from "@earendil-works/pi-coding-agent";

export function getPiInvocation(cwd: string, sessionFile: string) {
	const entry = process.argv[1];
	if (!entry || !existsSync(entry)) {
		throw new Error("The Pi CLI entrypoint is no longer available. Restart Pi and try again.");
	}

	const { resumeFlags, offline, unknownFlags } = parseArgs(process.argv.slice(2));
	if (!resumeFlags) throw new Error("Cloning and forking require Pi 1.7.0 or later.");
	const argv = [
		process.execPath, resolve(entry),
		"--agent-dir", resolve(getAgentDir()),
		"--session-dir", dirname(sessionFile),
		"--session", sessionFile, ...resumeFlags,
	];
	if (offline) argv.push("--offline");

	// Pi consumes --agent-dir before parsing the remaining unknown flags as extension options.
	unknownFlags.delete("agent-dir");
	unknownFlags.delete("api-key");
	for (const [name, value] of unknownFlags) {
		argv.push(typeof value === "string" ? `--${name}=${value}` : `--${name}`);
	}

	// Pi resolves relative CLI resources from the process cwd, but runs the session in its header's cwd.
	return { cwd: resumeFlags.length || unknownFlags.size ? process.cwd() : cwd, argv };
}
