import { ghostty } from "./ghostty.ts";
import { herdr } from "./herdr.ts";
import { rex } from "./rex.ts";
import { windowsTerminal } from "./windows-terminal.ts";

const destinations = [
	{ value: "right", location: "pane to the right" },
	{ value: "down", location: "pane below" },
	{ value: "tab", location: "tab" },
	{ value: "window", location: "terminal window" },
] as const;

type Destination = typeof destinations[number]["value"];

export interface LaunchRequest {
	argv: string[];
	cwd: string;
	destination: Destination;
}

export interface TerminalAdapter {
	isCurrent(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean;
	// Validate before the session is written. Dispatch only after the file exists.
	prepareLaunch(request: LaunchRequest): () => Promise<void>;
}

function windowTerminal(platform: NodeJS.Platform) {
	return platform === "win32" ? windowsTerminal : platform === "darwin" ? ghostty : undefined;
}

function availableDestinations(platform: NodeJS.Platform) {
	return destinations.filter(({ value }) => value !== "window" || windowTerminal(platform));
}

export function completeDestination(prefix: string, platform = process.platform) {
	const query = prefix.trimStart().toLowerCase();
	const matches = availableDestinations(platform)
		.filter(({ value }) => value !== query && value.startsWith(query))
		.map(({ value, location }) => ({ value, label: value, description: `New ${location}` }));
	return matches.length ? matches : null;
}

// Multiplexers own panes and tabs even when an outer terminal's environment is inherited.
const adapters = [herdr, rex, ghostty, windowsTerminal];

export function resolveTarget(
	args: string,
	platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
) {
	const input = args.trim().toLowerCase() || "right";
	const choices = availableDestinations(platform);
	const target = choices.find(({ value }) => value === input);
	if (!target) {
		if (input === "window") {
			throw new Error("Opening a terminal window requires Ghostty on macOS or Windows Terminal on Windows");
		}
		throw new Error(`Available destinations: ${choices.map(({ value }) => value).join(", ")} (default: right)`);
	}
	const adapter = target.value === "window" ? windowTerminal(platform)
		: adapters.find((candidate) => candidate.isCurrent(env, platform));
	if (!adapter) {
		const terminals = platform === "win32" ? "Herdr, Rex, or Windows Terminal"
			: platform === "darwin" ? "Herdr, Rex, or Ghostty" : "Herdr or Rex";
		throw new Error(`Run this command inside ${terminals} to create a pane or tab`);
	}
	return { adapter, destination: target.value, location: target.location };
}
