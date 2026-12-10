/**
 * State manager for the Extension Control Center.
 * Handles data loading, tree building, filtering, and toggle persistence.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fuzzyMatch } from "../../../utils/fuzzy";
import { getMCPConfigPath, logger } from "@oh-my-pi/pi-utils";
import type { ContextFile } from "../../../capability/context-file";
import type { ExtensionModule } from "../../../capability/extension-module";
import type { Hook } from "../../../capability/hook";
import type { MCPServer } from "../../../capability/mcp";
import type { Prompt } from "../../../capability/prompt";
import type { Rule } from "../../../capability/rule";
import type { Skill } from "../../../capability/skill";
import type { SlashCommand } from "../../../capability/slash-command";
import type { CustomTool } from "../../../capability/tool";
import type { EffectiveExtensionRoots, SourceMeta } from "../../../capability/types";
import {
	disableProvider,
	enableProvider,
	getProviderInfo,
	getAllProvidersInfo,
	isProviderEnabled,
	loadCapability,
} from "../../../discovery";
import { createSourceMeta, getExtensionNameFromPath } from "../../../discovery/helpers";
import { isExtensionFile, listPackageExtensionModules } from "../../../extensibility/extensions/loader";
import { readDisabledServers, readEnabledServers } from "../../../mcp/config-writer";
import type { MCPDroppedServer } from "../../../mcp/transforms";
import { commandPreview } from "../../../extensibility/inventory/inspector-model";
import { inferMcpTransport } from "../../../extensibility/inventory/mcp-runtime";
import {
	type DisabledReason,
	type Extension,
	type ExtensionKind,
	type ExtensionState,
	isShadowedExtension,
	makeExtensionId,
	sourceFromMeta,
} from "../../../extensibility/inventory/types";

/** Sidebar tree node: a provider, a kind group, or a collapsed branch of both. */
export interface TreeNode {
	id: string;
	label: string;
	type: "provider" | "kind";
	enabled: boolean;
	collapsed: boolean;
	children: TreeNode[];
	count?: number;
}

/** One row of the keyboard-navigable, flattened sidebar. */
export interface FlatTreeItem {
	node: TreeNode;
	depth: number;
	index: number;
}

/** Provider tab of the extension control center ("all" plus each provider). */
export interface ProviderTab {
	id: string;
	label: string;
	enabled: boolean;
	count: number;
}

/** Snapshot of the dashboard list, filtered by tab and search, with its selection. */
export interface DashboardState {
	tabs: ProviderTab[];
	activeTabIndex: number;
	extensions: Extension[];
	tabFiltered: Extension[];
	searchFiltered: Extension[];
	searchQuery: string;
	listIndex: number;
	scrollOffset: number;
	selected: Extension | null;
}

/** The two settings operations group toggles need from a Settings instance. */
export interface ExtensionSettingsManager {
	getDisabledExtensions(): string[];
	setDisabledExtensions(ids: string[]): void;
}

/**
 * Provider-level gate for one discovered item: the whole-provider switch, plus
 * the `~/` opt-in for user-level items of foreign tools. Item-level disable and
 * shadowing take precedence and are decided by the caller.
 *
 * Mirrors the loader's foreign gate (`allowedRoots` / `isSourceEnabled`,
 * #10666/#10743): a user-scope `claude-plugins` item whose `origin` is not the
 * foreign `~/.claude` tree is an omp-native marketplace root under
 * `~/.omp/plugins` and loads without the opt-in — so the dashboard must render
 * it active, not a phantom `user-opt-in` disabled (#12776).
 */
function resolveState(
	source: SourceMeta,
	isDisabled: boolean,
	isShadowed: boolean | undefined,
): { state: ExtensionState; disabledReason?: DisabledReason } {
	if (isDisabled) return { state: "disabled", disabledReason: "item-disabled" };
	if (isShadowed) return { state: "shadowed", disabledReason: "shadowed" };
	if (!isProviderEnabled(source.provider)) return { state: "disabled", disabledReason: "provider-disabled" };
	return { state: "active" };
}

/** Provider that labels installed-plugin and configured-package modules; it owns their sibling skills/tools. */
const PACKAGE_MODULE_PROVIDER = "omp-plugins";

/**
 * Extension modules the loader appends after native discovery — installed
 * plugin entries and configured `extensions` paths — that `disabledExtensions`
 * can toggle. Configured file paths are omitted: they load regardless of that
 * list. Explicit-only sessions ignore the list entirely, so they contribute none.
 * Entries whose real file a native module or a loaded JS/TS hook factory
 * already covers are skipped, matching the loader's realpath dedup: the loader
 * adds those paths first, so `extension-module:<name>` could not unload them.
 */
async function loadPackageModules(
	cwd: string,
	roots: EffectiveExtensionRoots,
	nativeModules: readonly ExtensionModule[],
	disabledIds: string[],
): Promise<ExtensionModule[]> {
	if (roots.mode !== "merge") return [];
	const [explicit, configured, hooks] = await Promise.all([
		listPackageExtensionModules(roots.explicit, cwd, { plugins: true, configuredLevel: "user" }),
		listPackageExtensionModules(roots.configured, cwd, { plugins: false, configuredLevel: roots.configuredLevel }),
		// Runtime view (no includeDisabled): a disabled hook is not loaded, so its
		// file falls through to the package lane and the module id gates it.
		loadCapability<Hook>("hooks", { cwd, disabledExtensions: disabledIds, extensionRoots: roots }),
	]);
	const hookFactories = hooks.items.map(hook => hook.path).filter(file => isExtensionFile(path.basename(file)));
	const realpath = (file: string) => fs.realpath(file).catch(() => path.resolve(file));
	const seen = new Set(
		await Promise.all([...nativeModules.map(module => module.path), ...hookFactories].map(realpath)),
	);
	const providerName = getProviderInfo(PACKAGE_MODULE_PROVIDER)?.displayName ?? PACKAGE_MODULE_PROVIDER;
	const modules: ExtensionModule[] = [];
	for (const entry of [...explicit, ...configured]) {
		if (!entry.toggleable) continue;
		const key = await realpath(entry.path);
		if (seen.has(key)) continue;
		seen.add(key);
		modules.push({
			name: getExtensionNameFromPath(entry.path),
			path: entry.path,
			level: entry.level,
			_source: { ...createSourceMeta(PACKAGE_MODULE_PROVIDER, entry.path, entry.level), providerName },
		});
	}
	return modules;
}

/**
 * Adapt a Settings instance or object with get/set methods into ExtensionSettingsManager.
 */
export function createExtensionSettingsAdapter(settings: {
	get(key: "disabledExtensions"): unknown;
	set(key: "disabledExtensions", value: unknown): void;
}): ExtensionSettingsManager {
	return {
		getDisabledExtensions: () => (settings.get("disabledExtensions") as string[]) ?? [],
		setDisabledExtensions: (ids: string[]) => settings.set("disabledExtensions", ids),
	};
}

/**
 * Load all extensions from all capabilities.
 *
 * `extensionRoots` are the session's extension-package lanes; when given,
 * installed-plugin and configured-package modules are listed beside native
 * ones. Only `disabledExtensions` gates those at runtime, so their state
 * ignores provider switches.
 *
 * `builtinDrops` are the MCP servers the session's manager left unconnected
 * because a built-in transform dropped them (`MCPManager.getBuiltinDrops`);
 * their rows show as disabled.
 */
export async function loadAllExtensions(
	cwd?: string,
	disabledIds?: string[],
	extensionRoots?: EffectiveExtensionRoots,
	builtinDrops?: ReadonlyMap<string, MCPDroppedServer>,
): Promise<Extension[]> {
	const extensions: Extension[] = [];
	const effectiveDisabledIds = disabledIds ?? [];
	const disabledExtensions = new Set<string>(effectiveDisabledIds);

	// Helper to convert capability items to extensions
	function addItems<T extends { name: string; path: string; _source: SourceMeta }>(
		items: T[],
		kind: ExtensionKind,
		opts?: {
			getDescription?: (item: T) => string | undefined;
			getTrigger?: (item: T) => string | undefined;
			getShadowedBy?: (item: T) => string | undefined;
			/** Skip the provider gate for items only `disabledExtensions` controls. */
			itemGateOnly?: boolean;
		},
	): void {
		for (const item of items) {
			const id = makeExtensionId(kind, item.name);
			const skillMeta = item as Partial<Skill>;
			const author = skillMeta.author;
			const repo = skillMeta.repo;
			const tags = skillMeta.tags;
			const group = skillMeta.group;

			const isDisabled =
				disabledExtensions.has(id) ||
				isSkillDisabledByGroup({ kind, author, repo, tags, group } as Extension, disabledExtensions);
			const isShadowed = (item as { _shadowed?: boolean })._shadowed;
			const providerEnabled = isProviderEnabled(item._source.provider);

			let state: ExtensionState;
			let disabledReason: "shadowed" | "provider-disabled" | "item-disabled" | undefined;

			// Item-disabled takes precedence over shadowed
			if (isDisabled) {
				state = "disabled";
				disabledReason = "item-disabled";
			} else if (isShadowed) {
				state = "shadowed";
				disabledReason = "shadowed";
			} else if (!providerEnabled) {
				state = "disabled";
				disabledReason = "provider-disabled";
			} else {
				state = "active";
			}

			extensions.push({
				id,
				kind,
				name: item.name,
				displayName: item.name,
				description: opts?.getDescription?.(item),
				trigger: opts?.getTrigger?.(item),
				path: item.path,
				source: sourceFromMeta(item._source),
				state,
				disabledReason,
				shadowedBy: opts?.getShadowedBy?.(item),
				raw: item,
				author,
				repo,
				tags,
				group,
			});
		}
	}

	const loadOpts = {
		cwd,
		includeDisabled: true,
		disabledExtensions: effectiveDisabledIds,
		isSourceDisabled: (source: SourceMeta) => resolveState(source, false, undefined).state === "disabled",
	};

	// Load skills
	try {
		const skills = await loadCapability<Skill>("skills", loadOpts);
		addItems(skills.all, "skill", {
			getDescription: s => s.frontmatter?.description,
			getTrigger: s => s.frontmatter?.globs?.join(", "),
		});
	} catch (error) {
		logger.warn("Failed to load skills capability", { error: String(error) });
	}

	// Load rules
	try {
		const rules = await loadCapability<Rule>("rules", loadOpts);
		addItems(rules.all, "rule", {
			getDescription: r => r.description,
			getTrigger: r => r.globs?.join(", ") || (r.alwaysApply ? "always" : undefined),
		});
	} catch (error) {
		logger.warn("Failed to load rules capability", { error: String(error) });
	}

	// Load custom tools
	try {
		const tools = await loadCapability<CustomTool>("tools", loadOpts);
		addItems(tools.all, "tool", {
			getDescription: t => t.description,
		});
	} catch (error) {
		logger.warn("Failed to load tools capability", { error: String(error) });
	}

	// Load extension modules: native capability items, then the plugin and
	// configured-package entries the loader appends outside that capability.
	try {
		const modules = await loadCapability<ExtensionModule>("extension-modules", loadOpts);
		const nativeModules = modules.all.filter(module => module._source.provider === "native");
		addItems(nativeModules, "extension-module");
		if (extensionRoots) {
			const packageModules = await loadPackageModules(
				cwd ?? process.cwd(),
				extensionRoots,
				nativeModules,
				effectiveDisabledIds,
			);
			addItems(packageModules, "extension-module", { itemGateOnly: true });
		}
	} catch (error) {
		logger.warn("Failed to load extension-modules capability", { error: String(error) });
	}

	// Load MCP servers. The dashboard mirrors `/mcp list` (issue #3827) by
	// honoring the same disable signals: the dashboard-private settings list,
	// the per-server `enabled: false` flag, and the user-level `disabledServers`
	// denylist that `/mcp disable` writes through `setServerDisabled`. The
	// user-level `enabledServers` allowlist overrides a non-writable source's
	// `enabled: false` (e.g. opencode.json) but never the denylist. A server a
	// built-in transform dropped is disabled too, until it is enabled explicitly.
	try {
		const userMcpPath = cwd ? getMCPConfigPath("user", cwd) : undefined;
		const [mcpDisabledNames, mcpForcedEnabled] = await Promise.all([
			userMcpPath
				? readDisabledServers(userMcpPath)
						.then(list => new Set(list))
						.catch(() => new Set<string>())
				: Promise.resolve(new Set<string>()),
			userMcpPath
				? readEnabledServers(userMcpPath)
						.then(list => new Set(list))
						.catch(() => new Set<string>())
				: Promise.resolve(new Set<string>()),
		]);
		const mcps = await loadCapability<MCPServer>("mcps", loadOpts);
		for (const server of mcps.all) {
			const id = makeExtensionId("mcp", server.name);
			const forced = mcpForcedEnabled.has(server.name);
			const sourceSaysDisabled = server.enabled === false && !forced;
			const isDisabled =
				mcpDisabledNames.has(server.name) ||
				disabledExtensions.has(id) ||
				sourceSaysDisabled ||
				builtinDrops?.has(server.name) === true;
			const { state, disabledReason } = resolveState(
				server._source,
				isDisabled,
				(server as { _shadowed?: boolean })._shadowed,
			);

			extensions.push({
				id,
				kind: "mcp",
				name: server.name,
				displayName: server.name,
				// Config command/url is plumbing, not a description. Live
				// identity comes from serverInfo at inspector render time.
				description: undefined,
				trigger: inferMcpTransport(server),
				path: server._source.path,
				source: sourceFromMeta(server._source),
				state,
				disabledReason,
				raw: server,
			});
		}
	} catch (error) {
		logger.warn("Failed to load mcps capability", { error: String(error) });
	}

	// Load prompts
	try {
		const prompts = await loadCapability<Prompt>("prompts", loadOpts);
		addItems(prompts.all, "prompt", {
			getDescription: () => undefined,
			getTrigger: p => `/prompts:${p.name}`,
		});
	} catch (error) {
		logger.warn("Failed to load prompts capability", { error: String(error) });
	}

	// Load slash commands
	try {
		const commands = await loadCapability<SlashCommand>("slash-commands", loadOpts);
		addItems(commands.all, "slash-command", {
			getDescription: c => {
				const preserved = typeof c.description === "string" ? c.description.trim() : "";
				return preserved.length > 0 ? preserved : commandPreview(c.content).description;
			},
			getTrigger: c => `/${c.name}`,
		});
	} catch (error) {
		logger.warn("Failed to load slash-commands capability", { error: String(error) });
	}

	// Load hooks
	try {
		const hooks = await loadCapability<Hook>("hooks", loadOpts);
		for (const hook of hooks.all) {
			const id = makeExtensionId("hook", `${hook.type}:${hook.tool}:${hook.name}`);
			const { state, disabledReason } = resolveState(
				hook._source,
				disabledExtensions.has(id),
				(hook as { _shadowed?: boolean })._shadowed,
			);

			extensions.push({
				id,
				kind: "hook",
				name: hook.name,
				displayName: hook.name,
				description: `${hook.type}-${hook.tool}`,
				trigger: `${hook.type}:${hook.tool}`,
				path: hook.path,
				source: sourceFromMeta(hook._source),
				state,
				disabledReason,
				raw: hook,
			});
		}
	} catch (error) {
		logger.warn("Failed to load hooks capability", { error: String(error) });
	}

	// Load context files
	try {
		const contextFiles = await loadCapability<ContextFile>("context-files", loadOpts);
		for (const file of contextFiles.all) {
			// Extract filename from path for display
			const name = path.basename(file.path);
			const id = makeExtensionId("context-file", `${file.level}:${name}`);
			const { state, disabledReason } = resolveState(
				file._source,
				disabledExtensions.has(id),
				(file as { _shadowed?: boolean })._shadowed,
			);

			extensions.push({
				id,
				kind: "context-file",
				name,
				displayName: name,
				description: file.level === "user" ? "User-level context" : "Project-level context",
				path: file.path,
				source: sourceFromMeta(file._source),
				state,
				disabledReason,
				raw: file,
			});
		}
	} catch (error) {
		logger.warn("Failed to load context-files capability", { error: String(error) });
	}

	return extensions;
}

/**
 * Build sidebar tree from extensions.
 * Groups by provider → kind.
 */
export function buildSidebarTree(extensions: Extension[]): TreeNode[] {
	const providers = getAllProvidersInfo();
	const tree: TreeNode[] = [];

	// Group extensions by provider and kind
	const byProvider = new Map<string, Map<ExtensionKind, Extension[]>>();

	for (const ext of extensions) {
		const providerId = ext.source.provider;
		if (!byProvider.has(providerId)) {
			byProvider.set(providerId, new Map());
		}
		const byKind = byProvider.get(providerId)!;
		if (!byKind.has(ext.kind)) {
			byKind.set(ext.kind, []);
		}
		byKind.get(ext.kind)!.push(ext);
	}

	// Build tree nodes for each provider (show ALL providers, even if disabled/empty)
	for (const provider of providers) {
		// Skip the 'native' provider as it cannot be toggled
		if (provider.id === "native") continue;

		const byKind = byProvider.get(provider.id);
		const kindNodes: TreeNode[] = [];
		let totalCount = 0;

		if (byKind && byKind.size > 0) {
			for (const [kind, exts] of byKind) {
				totalCount += exts.length;
				kindNodes.push({
					id: `${provider.id}:${kind}`,
					label: getKindDisplayName(kind),
					type: "kind",
					enabled: provider.enabled,
					collapsed: true,
					children: [],
					count: exts.length,
				});
			}

			// Sort kind nodes by count (most items first)
			kindNodes.sort((a, b) => (b.count || 0) - (a.count || 0));
		}

		tree.push({
			id: provider.id,
			label: provider.displayName,
			type: "provider",
			enabled: provider.enabled,
			collapsed: false,
			children: kindNodes,
			count: totalCount,
		});
	}

	return tree;
}

/**
 * Flatten tree for keyboard navigation.
 */
export function flattenTree(tree: TreeNode[]): FlatTreeItem[] {
	const flat: FlatTreeItem[] = [];
	let index = 0;

	function walk(node: TreeNode, depth: number): void {
		flat.push({ node, depth, index: index++ });
		if (!node.collapsed) {
			for (const child of node.children) {
				walk(child, depth + 1);
			}
		}
	}

	for (const node of tree) {
		walk(node, 0);
	}

	return flat;
}

/**
 * Apply fuzzy filter to extensions.
 */
export function applyFilter(extensions: Extension[], query: string): Extension[] {
	if (!query.trim()) {
		return extensions;
	}

	const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) {
		return extensions;
	}

	return extensions.filter(ext => {
		const searchable = [
			ext.name,
			ext.displayName,
			ext.description || "",
			ext.trigger || "",
			ext.source.providerName,
			ext.kind,
		].join(" ");

		return tokens.every(token => fuzzyMatch(token, searchable).matches);
	});
}

/**
 * Get display name for extension kind.
 */
function getKindDisplayName(kind: ExtensionKind): string {
	switch (kind) {
		case "extension-module":
			return "Extension Modules";
		case "skill":
			return "Skills";
		case "rule":
			return "Rules";
		case "tool":
			return "Tools";
		case "mcp":
			return "MCP Servers";
		case "prompt":
			return "Prompts";
		case "instruction":
			return "Instructions";
		case "context-file":
			return "Context Files";
		case "hook":
			return "Hooks";
		case "slash-command":
			return "Slash Commands";
		default:
			return kind;
	}
}

/**
 * Build provider tabs from extensions.
 */
export function buildProviderTabs(extensions: Extension[]): ProviderTab[] {
	const providers = getAllProvidersInfo();
	const tabs: ProviderTab[] = [];

	// Count extensions per provider
	const countByProvider = new Map<string, number>();
	for (const ext of extensions) {
		const count = countByProvider.get(ext.source.provider) ?? 0;
		countByProvider.set(ext.source.provider, count + 1);
	}

	// ALL tab first
	tabs.push({
		id: "all",
		label: "ALL",
		enabled: true,
		count: extensions.length,
	});

	// Provider tabs (skip native)
	for (const provider of providers) {
		if (provider.id === "native") continue;
		const count = countByProvider.get(provider.id) ?? 0;
		tabs.push({
			id: provider.id,
			label: provider.displayName,
			enabled: provider.enabled,
			count,
		});
	}

	// Sort: ALL first, then enabled by count, then disabled by count, then empty
	tabs.sort((a, b) => {
		if (a.id === "all") return -1;
		if (b.id === "all") return 1;

		// Categorize: 0 = enabled with content, 1 = disabled, 2 = empty+enabled
		const category = (t: ProviderTab) => {
			if (t.count === 0 && t.enabled) return 2; // empty
			if (!t.enabled) return 1; // disabled
			return 0; // enabled with content
		};

		const aCat = category(a);
		const bCat = category(b);
		if (aCat !== bCat) return aCat - bCat;

		// Within same category, sort by count descending
		return b.count - a.count;
	});

	return tabs;
}

/**
 * Filter extensions by provider tab.
 */
export function filterByProvider(extensions: Extension[], providerId: string): Extension[] {
	if (providerId === "all") {
		return extensions;
	}
	return extensions.filter(ext => ext.source.provider === providerId);
}

export { isShadowedExtension } from "../../../extensibility/inventory/types";

export function isSkillDisabledByGroup(ext: Partial<Extension>, disabled: Set<string>): boolean {
	if (ext.kind !== "skill") return false;
	if (
		ext.group &&
		(disabled.has(`skill-dir:${ext.group}`) ||
			disabled.has(`skill-repo:${ext.group}`) ||
			disabled.has(`skill-author:${ext.group}`))
	) {
		return true;
	}
	if (ext.repo && disabled.has(`skill-repo:${ext.repo}`)) {
		return true;
	}
	if (ext.author && (disabled.has(`skill-author:${ext.author}`) || disabled.has(`skill-repo:${ext.author}`))) {
		return true;
	}
	if (ext.tags) {
		for (const tag of ext.tags) {
			if (disabled.has(`skill-tag:${tag}`)) return true;
		}
	}
	return false;
}

/**
 * Flip one synthetic skill-group key, writing the key plus every matching skill
 * id so the immediate paint and the next reload resolve the same membership.
 */
function toggleSkillGroup(
	extensions: readonly Extension[],
	groupAxis: "tag" | "dir" | "repo" | "author",
	groupValue: string,
	settings: ExtensionSettingsManager,
): string[] {
	const disabled = new Set(settings.getDisabledExtensions());
	const key = `skill-${groupAxis}:${groupValue}`;
	const wasDisabled = disabled.has(key);
	const matches = extensions.filter(
		ext =>
			ext.kind === "skill" &&
			(groupAxis === "tag"
				? ext.tags?.includes(groupValue)
				: groupAxis === "dir"
					? ext.group === groupValue
					: groupAxis === "repo"
						? ext.repo === groupValue || ext.author === groupValue || ext.group === groupValue
						: ext.author === groupValue || ext.group === groupValue),
	);
	if (wasDisabled) {
		disabled.delete(key);
		for (const skill of matches) disabled.delete(skill.id);
	} else {
		disabled.add(key);
		for (const skill of matches) disabled.add(skill.id);
	}
	const ids = [...disabled];
	settings.setDisabledExtensions(ids);
	return ids;
}

/**
 * Apply setting-backed item disable overrides to an existing dashboard state.
 * This gives the UI immediate feedback while the full capability refresh runs.
 */
export function applyDisabledExtensionsToState(state: DashboardState, disabledIds: string[]): DashboardState {
	const disabled = new Set(disabledIds);
	const updateExtension = (ext: Extension): Extension => {
		const isDisabled = disabled.has(ext.id) || isSkillDisabledByGroup(ext, disabled);
		if (isDisabled) {
			if (ext.state === "disabled" && ext.disabledReason === "item-disabled") return ext;
			return { ...ext, state: "disabled", disabledReason: "item-disabled" };
		}

		if (ext.state !== "disabled" || ext.disabledReason !== "item-disabled") return ext;
		if (!isProviderEnabled(ext.source.provider)) {
			return { ...ext, state: "disabled", disabledReason: "provider-disabled" };
		}

		if (isShadowedExtension(ext)) {
			const shadowed: Extension = { ...ext, state: "shadowed", disabledReason: "shadowed" };
			return shadowed;
		}

		const enabled: Extension = { ...ext, state: "active" };
		delete enabled.disabledReason;
		return enabled;
	};

	return {
		...state,
		extensions: state.extensions.map(updateExtension),
		tabFiltered: state.tabFiltered.map(updateExtension),
		searchFiltered: state.searchFiltered.map(updateExtension),
		selected: state.selected ? updateExtension(state.selected) : null,
	};
}

/**
 * Toggle extension state and update settings.
 */
export function toggleExtensionState(
	state: DashboardState,
	extension: Extension,
	settings: ExtensionSettingsManager,
): DashboardState {
	const newDisabled = new Set(settings.getDisabledExtensions());
	const isDisabled = newDisabled.has(extension.id) || isSkillDisabledByGroup(extension, newDisabled);

	if (isDisabled) {
		newDisabled.delete(extension.id);
		// When re-enabling a skill, clear synthetic group keys that apply to it
		if (extension.kind === "skill") {
			if (extension.group) {
				newDisabled.delete(`skill-dir:${extension.group}`);
				newDisabled.delete(`skill-repo:${extension.group}`);
				newDisabled.delete(`skill-author:${extension.group}`);
			}
			if (extension.repo) {
				newDisabled.delete(`skill-repo:${extension.repo}`);
			}
			if (extension.author) {
				newDisabled.delete(`skill-author:${extension.author}`);
			}
			if (extension.tags) {
				for (const tag of extension.tags) {
					newDisabled.delete(`skill-tag:${tag}`);
				}
			}
		}
	} else {
		newDisabled.add(extension.id);
	}

	const disabledList = Array.from(newDisabled);
	settings.setDisabledExtensions(disabledList);
	return applyDisabledExtensionsToState(state, disabledList);
}

/**
 * Bulk toggle a group of skills (by tag, dir, repo, or author). The membership
 * and persistence math lives in the dashboard's shared `toggleSkillGroup`, so
 * the group-header toggle and this API write identical `disabledExtensions`
 * lists.
 */
export function toggleGroup(
	state: DashboardState,
	groupKind: "tag" | "dir" | "repo" | "author",
	groupName: string,
	settings: ExtensionSettingsManager,
): DashboardState {
	const disabledList = toggleSkillGroup(state.extensions, groupKind, groupName, settings);
	return applyDisabledExtensionsToState(state, disabledList);
}

/**
 * Create initial dashboard state.
 */
export async function createInitialState(cwd?: string, disabledIds?: string[]): Promise<DashboardState> {
	const extensions = await loadAllExtensions(cwd, disabledIds);
	const tabs = buildProviderTabs(extensions);
	const tabFiltered = extensions; // "all" tab by default
	const searchFiltered = tabFiltered;

	return {
		tabs,
		activeTabIndex: 0,
		extensions,
		tabFiltered,
		searchFiltered,
		searchQuery: "",
		listIndex: 0,
		scrollOffset: 0,
		selected: searchFiltered[0] ?? null,
	};
}

/**
 * Toggle provider enabled state.
 */
export function toggleProvider(providerId: string): boolean {
	if (isProviderEnabled(providerId)) {
		disableProvider(providerId);
		return false;
	} else {
		enableProvider(providerId);
		return true;
	}
}
