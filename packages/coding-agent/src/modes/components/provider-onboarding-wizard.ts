/**
 * Provider Onboarding Wizard
 *
 * Interactive multi-step wizard for adding a new model provider. Composes
 * SchemaDrivenWizard for config fields with provider-specific orchestration
 * (name validation, config fields, confirm). `runProviderOnboarding` mounts
 * the sheet on the current shell and awaits its outcome.
 */
import { jsx, type JSXNode, type KeyEvent, type PasteEvent, signal, untrack } from "@oh-my-pi/pi-tui";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { ProviderConfigSchema } from "../../config/models-config-schema";
import { addProviderToModelsConfig } from "../../config/models-config-writer";
import { introspectSchema, type WizardField } from "../../config/schema-introspector";
import { getKeybindings } from "../../config/keybindings/keybindings";
import { matchesAppInterrupt, matchesSelectCancel } from "../../config/keybindings/matchers";
import { editLine, type LineState } from "../../ui/overlays/settings/line-edit";
import type { InteractiveModeContext } from "../types";
import { SchemaDrivenWizard, SchemaDrivenWizardView } from "./schema-driven-wizard";

export interface ProviderOnboardingResult {
	providerName: string;
	providerConfig: Record<string, unknown>;
}

/** What {@link runProviderOnboarding} resolves to. */
export type ProviderOnboardingOutcome = { saved: true } & ProviderOnboardingResult | { saved: false };

type OnboardingStep = "name" | "config" | "confirm";

/** Curated compat fields exposed in the wizard. */
const CURATED_COMPAT_FIELDS = new Set([
	"thinkingFormat",
	"supportsStore",
	"supportsDeveloperRole",
	"supportsReasoningEffort",
	"supportsToolChoice",
	"supportsStrictMode",
	"maxTokensField",
]);

/** Fields treated as required for provider onboarding. */
const PROVIDER_REQUIRED = new Set(["api", "baseUrl"]);

/** Human-readable labels for provider config fields. */
const PROVIDER_LABELS: Record<string, string> = {
	api: "API Type",
	baseUrl: "Base URL",
	apiKey: "API Key",
	auth: "Authentication",
	authHeader: "Send as Authorization header",
	disableStrictTools: "Disable strict tool mode",
	discovery: "Auto-discovery",
	"discovery.type": "Discovery type",
	"compat.thinkingFormat": "Thinking format",
	"compat.supportsStore": "Supports store",
	"compat.supportsDeveloperRole": "Supports developer role",
	"compat.supportsReasoningEffort": "Supports reasoning effort",
	"compat.supportsToolChoice": "Supports tool choice",
	"compat.supportsStrictMode": "Supports strict mode",
	"compat.maxTokensField": "Max tokens field",
};

/** Descriptions for provider config fields. */
const PROVIDER_DESCRIPTIONS: Record<string, string> = {
	api: "The API protocol this provider uses",
	baseUrl: "The provider's API endpoint URL",
	apiKey: "Environment variable name or literal API key",
	auth: "How the provider authenticates requests",
	authHeader: "Send the API key as Authorization: Bearer header",
	disableStrictTools: "Disable strict mode for tool definitions",
	"discovery.type": "Auto-discover available models from the provider",
	"compat.thinkingFormat": "How reasoning/thinking content is formatted",
	"compat.supportsStore": "Provider supports the store parameter",
	"compat.supportsDeveloperRole": "Provider supports developer system role",
	"compat.supportsReasoningEffort": "Provider supports reasoning effort control",
	"compat.supportsToolChoice": "Provider supports tool choice directives",
	"compat.supportsStrictMode": "Provider supports strict tool mode",
	"compat.maxTokensField": "Field name for max tokens (max_tokens vs max_completion_tokens)",
};

/** Visibility conditions for conditional fields. */
const PROVIDER_CONDITIONS: Record<string, (values: Record<string, unknown>) => boolean> = {
	apiKey: v => v.auth !== "none",
	authHeader: v => v.auth !== "none",
};

/** Fields too complex for the simple onboarding wizard (advanced users can edit models.yml). */
const WIZARD_EXCLUDED_KEYS = new Set(["headers", "models", "modelOverrides", "transport"]);

function buildProviderFields(): WizardField[] {
	return introspectSchema(ProviderConfigSchema, {
		requiredKeys: PROVIDER_REQUIRED,
		fieldLabels: PROVIDER_LABELS,
		fieldDescriptions: PROVIDER_DESCRIPTIONS,
		conditions: PROVIDER_CONDITIONS,
		maxDepth: 2,
	}).filter((f: WizardField) => {
		if (WIZARD_EXCLUDED_KEYS.has(f.key)) return false;
		if (f.key.startsWith("compat.")) {
			return CURATED_COMPAT_FIELDS.has(f.key.slice("compat.".length));
		}
		return true;
	});
}

/** Step state for one provider onboarding run. */
export class ProviderOnboardingModel {
	readonly rev = signal(0);
	readonly step = signal<OnboardingStep>("name");
	readonly name = signal("");
	readonly cursor = signal(0);
	readonly error = signal<string | undefined>(undefined);
	config: SchemaDrivenWizard | undefined;
	configValues: Record<string, unknown> = {};

	constructor(
		private readonly onComplete: (result: ProviderOnboardingResult) => void,
		private readonly onCancel: () => void,
		private readonly onChange: () => void = () => {},
	) {}

	key(key: KeyEvent): boolean {
		if (matchesAppInterrupt(key) || matchesSelectCancel(key)) {
			this.onCancel();
			return true;
		}
		const step = untrack(this.step);
		if (step === "config" && this.config) return this.config.key(key);
		if (getKeybindings().matches(key, "tui.input.submit") || key.id === "enter" || key.id === "return") {
			if (step === "name") this.#saveNameAndProceed();
			else if (step === "confirm") void this.#doSave();
			return true;
		}
		if (step === "name") {
			const next = editLine({ text: untrack(this.name), cursor: untrack(this.cursor) }, key);
			if (next) {
				this.name.set(next.text);
				this.cursor.set(next.cursor);
				this.#touch();
				return true;
			}
		}
		return false;
	}

	paste(text: string): void {
		if (untrack(this.step) !== "name") return;
		const before = untrack(this.name);
		const at = untrack(this.cursor);
		this.name.set(before.slice(0, at) + text + before.slice(at));
		this.cursor.set(at + text.length);
		this.#touch();
	}

	#touch(): void {
		this.rev.set(untrack(this.rev) + 1);
		this.onChange();
	}

	#saveNameAndProceed(): void {
		const name = untrack(this.name).trim();
		if (!name) {
			this.error.set("Provider name is required");
			this.#touch();
			return;
		}
		if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
			this.error.set("Name can only contain letters, numbers, dashes, and underscores");
			this.#touch();
			return;
		}
		this.name.set(name);
		this.cursor.set(name.length);
		this.error.set(undefined);
		this.step.set("config");
		this.config = new SchemaDrivenWizard(
			`Provider: ${name}`,
			buildProviderFields(),
			values => {
				this.configValues = values;
				this.config = undefined;
				this.step.set("confirm");
				this.#touch();
			},
			() => this.onCancel(),
			() => this.#touch(),
		);
		this.#touch();
	}

	async #doSave(): Promise<void> {
		const config: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(this.configValues)) {
			if (value === undefined || value === "" || value === false) continue;
			if (key.includes(".")) {
				const [parent, child] = key.split(".") as [string, string];
				if (!config[parent]) config[parent] = {};
				(config[parent] as Record<string, unknown>)[child] = value;
			} else {
				config[key] = value;
			}
		}
		const providerName = untrack(this.name);
		await addProviderToModelsConfig(providerName, config);
		this.onComplete({ providerName, providerConfig: config });
	}
}

function line(text: string, tone?: TspSpan["s"]): JSXNode {
	return jsx("text", { spans: tone ? [{ s: tone, t: text }] : [{ t: text }], wrap: "word" });
}

function nameStep(model: ProviderOnboardingModel): JSXNode[] {
	const parts: JSXNode[] = [
		line("Step 1: Provider Name", "accent"),
		line("Enter a unique name for this provider:"),
		jsx("input", {
			key: "name",
			prompt: "> ",
			text: () => {
				model.rev();
				return untrack(model.name);
			},
			cursor: () => {
				model.rev();
				return untrack(model.cursor);
			},
			sendable: false,
		}),
	];
	const error = untrack(model.error);
	if (error) parts.push(line(`✗ ${error}`, "error"));
	parts.push(line("[Enter to continue, Esc to cancel]", "muted"));
	return [jsx("col", { key: "name-step", gap: "sm", children: parts })];
}

function confirmStep(model: ProviderOnboardingModel): JSXNode[] {
	const parts: JSXNode[] = [
		line("Confirm Provider Configuration", "accent"),
		line(untrack(model.name), "accent"),
	];
	for (const [key, value] of Object.entries(model.configValues)) {
		if (value === undefined || value === "" || value === false) continue;
		parts.push(line(`  ${PROVIDER_LABELS[key] ?? key}: ${JSON.stringify(value)}`));
	}
	parts.push(line("[Enter to save, Esc to cancel]", "muted"));
	return [jsx("col", { key: "confirm-step", gap: "sm", children: parts })];
}

/** The provider onboarding sheet, driven by `model`. */
export function ProviderOnboarding(props: { readonly model: ProviderOnboardingModel }): JSXNode {
	const model = props.model;
	return jsx(
		"col",
		{
			role: "omp.providerOnboarding",
			onKey: (key: KeyEvent) => model.key(key),
			onPaste: (paste: PasteEvent) => {
				model.paste(paste.text);
				return true;
			},
			children: () => {
				model.rev();
				const step = untrack(model.step);
				const body: JSXNode[] = [];
				if (step === "config" && model.config) {
					body.push(
						jsx("col", {
							key: "config-step",
							gap: "sm",
							children: [
								line(`Provider: ${untrack(model.name)}`, "accent"),
								jsx(SchemaDrivenWizardView, { model: model.config }),
							],
						}),
					);
				} else if (step === "confirm") {
					body.push(...confirmStep(model));
				} else {
					body.push(...nameStep(model));
				}
				return jsx("overlay", {
					key: "sheet",
					role: "omp.overlay.providerOnboarding",
					head: "Add Provider",
					anchor: "center",
					size: "md",
					modal: true,
					children: jsx("col", { gap: "lg", children: body }),
				});
			},
		},
	);
}

/** Mount the wizard on `ctx`'s shell and resolve with what the user did. */
export async function runProviderOnboarding(ctx: InteractiveModeContext): Promise<ProviderOnboardingOutcome> {
	const { promise, resolve } = Promise.withResolvers<ProviderOnboardingOutcome>();
	const model = new ProviderOnboardingModel(
		result => resolve({ saved: true, ...result }),
		() => resolve({ saved: false }),
	);
	const overlay = ctx.shell.overlays.show(() => jsx(ProviderOnboarding, { model }));
	try {
		return await promise;
	} finally {
		overlay.close();
	}
}
