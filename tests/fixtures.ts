import assert from "node:assert/strict";
import childProcess, { type ExecFileOptions } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import type { TestContext } from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";

export type CliReply = { stdout?: string; stderr?: string; error?: Error };

export function mockCli(t: TestContext, respond?: (args: string[]) => CliReply | undefined) {
	const calls: { command: string; args: string[] }[] = [];
	t.mock.method(childProcess, "execFile", (
		command: string, args: string[], options: ExecFileOptions,
		callback: (error: Error | null, stdout: string, stderr: string) => void,
	) => {
		assert.equal(options.shell, undefined);
		const reply = respond?.(args);
		calls.push({ command, args });
		callback(reply?.error ?? null, reply?.stdout ?? "", reply?.stderr ?? "");
	});
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	return calls;
}

export function assistantMessage(text: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage {
	return {
		role: "assistant", content: [{ type: "text", text }],
		api: "openai-responses", provider: "openai", model: "gpt-4o",
		usage: {
			input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop", timestamp: 1,
		...overrides,
	};
}
