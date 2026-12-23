import { execFile } from "node:child_process";

export function runCli(command: string, args: string[], timeout = 30_000): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(command, args, { encoding: "utf8", windowsHide: true, timeout }, (error, stdout, stderr) => {
			if (error) reject(new Error(stderr.trim().replace(/^Error:\s*/, "") || error.message));
			else resolve(stdout);
		});
	});
}
