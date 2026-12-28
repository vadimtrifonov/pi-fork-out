import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { selectForkEntry } from "./picker.ts";
import { getPiInvocation } from "./pi-command.ts";
import { createBranch, getConversation, takeDraft } from "./sessions.ts";
import { completeDestination, resolveTarget } from "./terminals/index.ts";

async function openBranch(
	command: "clone-out" | "fork-out",
	args: string,
	ctx: ExtensionCommandContext,
): Promise<void> {
	let sessionFile: string | undefined;
	try {
		if (ctx.mode !== "tui") throw new Error("This command requires interactive mode");
		const { adapter, destination, location } = resolveTarget(args);
		const conversation = getConversation(ctx.sessionManager);
		const clone = command === "clone-out";
		const selected = clone ? undefined : await selectForkEntry(ctx, conversation.entries);
		if (!clone && !selected) return;

		const branch = createBranch(conversation, selected);
		const { cwd, argv } = getPiInvocation(ctx.cwd, branch.file);
		const launch = adapter.prepareLaunch({ cwd, argv, destination });

		sessionFile = branch.save();
		await launch();

		ctx.ui.notify(`Opened ${clone ? "clone" : "fork"} in a new ${location}`, "info");
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const kept = sessionFile ? `\nSession copy kept at: ${sessionFile}` : "";
		ctx.ui.notify(`/${command}: ${message}${kept}`, "error");
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", (event, ctx) => {
		const header = ctx.sessionManager.getHeader();
		if (!header?.parentSession || !("forkOutSharedHistory" in header) || !header.forkOutSharedHistory) return;

		event.systemPromptOptions.sections.fork =
			`This session branched at ${header.timestamp}. Earlier history is shared with the parent session.`;
	});

	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const draft = await takeDraft(ctx.sessionManager);
		if (draft !== undefined) ctx.ui.setEditorText(draft);
	});

	pi.registerCommand("clone-out", {
		description:
			"Clone the current session into a new pane, tab, or window (default: pane to the right)",
		getArgumentCompletions: completeDestination,
		handler: (args, ctx) => openBranch("clone-out", args, ctx),
	});

	pi.registerCommand("fork-out", {
		description:
			"Fork from the active branch into a new pane, tab, or window (default: pane to the right)",
		getArgumentCompletions: completeDestination,
		handler: (args, ctx) => openBranch("fork-out", args, ctx),
	});
}
