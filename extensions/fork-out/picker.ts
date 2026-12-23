import { DynamicBorder, TreeSelectorComponent, type ExtensionCommandContext, type SessionEntry, type SessionTreeNode } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, type Keybinding } from "@earendil-works/pi-tui";

export async function selectForkEntry(
	ctx: ExtensionCommandContext,
	entries: SessionEntry[],
): Promise<SessionEntry | undefined> {
	const selectedId = await ctx.ui.custom<string | undefined>((tui, theme, keybindings, done) => {
		// Give Pi only the active path, even when the user switches to the "all" filter.
		const nodes: SessionTreeNode[] = entries.map((entry) => ({
			entry,
			label: ctx.sessionManager.getLabel(entry.id),
			children: [],
		}));
		for (let i = 1; i < nodes.length; i++) nodes[i - 1].children.push(nodes[i]);
		const list = new TreeSelectorComponent(
			nodes.slice(0, 1), entries.at(-1)?.id ?? null, tui.terminal.rows,
			done, () => done(undefined), undefined, undefined, "no-tools",
		).getTreeList();
		list.onLabelEdit = undefined;

		const border = new DynamicBorder((text) => theme.fg("border", text));
		const key = (action: Keybinding) => (keybindings.getKeys(action)[0] ?? "")
			.replace(/\bup\b/g, "↑").replace(/\bdown\b/g, "↓")
			.replace(/\bleft\b/g, "←").replace(/\bright\b/g, "→");
		const cancel = [...new Set([...keybindings.getKeys("tui.select.cancel"), "ctrl+c"])].join("/");
		const help = `${key("tui.select.up")}/${key("tui.select.down")} move · `
			+ `${key("tui.editor.cursorLeft")}/${key("tui.editor.cursorRight")} page · `
			+ `${key("tui.select.confirm")} fork · ${cancel} cancel`;

		const component = {
			focused: false,
			render(width: number) {
				if (!this.focused) return [];
				const search = theme.fg("muted", "  Type to search: ") + theme.fg("accent", list.getSearchQuery());
				return [
					...border.render(width),
					truncateToWidth(theme.bold("  Fork session"), width),
					truncateToWidth(theme.fg("muted", "  " + help), width),
					truncateToWidth(search, width),
					...list.render(width),
					...border.render(width),
				];
			},
			invalidate: () => list.invalidate(),
			handleInput(data: string) {
				if (matchesKey(data, Key.ctrl("c"))) return done(undefined);
				list.handleInput(data);
				tui.requestRender();
			},
		};
		return component;
	});

	return entries.find((entry) => entry.id === selectedId);
}
