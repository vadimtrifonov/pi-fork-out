// Windows parses a single command line. Double backslashes before a closing or literal quote.
export function quoteWindowsArgument(value: string): string {
	if (value && !/[ \t"]/.test(value)) return value;
	const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&");
	return `"${escaped}"`;
}

// PowerShell also reads the typographic quotes U+2018 to U+201B as single quotes.
function quotePowerShell(value: string): string {
	return `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}

// Pass one pre-quoted command line: PowerShell 5.1 loses empty arguments and embedded quotes with `&`.
// Unlike Start-Process -Wait, Wait-Process waits for Pi alone, not every program it starts.
export function powerShellStart([exe, ...args]: string[], cwd: string): string {
	const commandLine = args.map(quoteWindowsArgument).join(" ");
	// -WorkingDirectory treats brackets as wildcards even in a single-quoted string.
	const directory = cwd.replace(/[`\[\]]/g, "`$&");
	return `Start-Process -FilePath ${quotePowerShell(exe)} -ArgumentList ${quotePowerShell(commandLine)} `
		+ `-WorkingDirectory ${quotePowerShell(directory)} -NoNewWindow -PassThru`;
}
