export function quoteShell(value: string): string {
	// Backslashes leave the quotes too: fish, unlike bash and zsh, reads them as escapes inside single quotes.
	return `'${value.replace(/['\\]/g, "'\\$&'")}'`;
}

export function checkInput(terminal: string, input: string, platform: NodeJS.Platform) {
	// The line editor may act on control characters or rewrite them during paste.
	if (/[\x00-\x1f\x7f]/.test(input)) {
		throw new Error(`${terminal}: launch arguments cannot contain ASCII control characters. Pass multiline prompts as file paths.`);
	}
	// Input can arrive before the shell leaves canonical mode. Reserve one byte for Enter.
	const limit = platform === "darwin" ? 1023 : platform === "linux" ? 4095 : undefined;
	if (limit && Buffer.byteLength(input) > limit) {
		throw new Error(`${terminal}: launch command exceeds the ${limit.toLocaleString("en-US")}-byte terminal input limit. Shorten paths or pass long prompts as files.`);
	}
}
