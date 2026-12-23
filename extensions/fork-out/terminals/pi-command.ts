import { existsSync } from "node:fs";
import { resolve } from "node:path";

// PowerShell also reads the typographic quotes U+2018 to U+201B as single quotes.
export function quotePowerShell(value: string): string {
	return `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}

export function getPiInvocation(): string[] {
	const piEntry = process.argv[1];
	if (piEntry) {
		const piCli = resolve(piEntry);
		if (existsSync(piCli)) return [process.execPath, piCli];
	}
	throw new Error("The Pi CLI entrypoint is no longer available. Restart Pi and try again.");
}
