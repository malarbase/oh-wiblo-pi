/**
 * Generic multi-step wizard driven by {@link WizardField} descriptors.
 *
 * The model owns the step state and the current field's draft; the JSX view
 * draws it with the current TUI nodes. All keys arrive at the view's `onKey`
 * so the same navigation works whether a field is an input or a choice list.
 */
import { jsx, type JSXNode, type KeyEvent, type PasteEvent, signal, untrack } from "@oh-my-pi/pi-tui";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import type { WizardField } from "../../config/schema-introspector";
import { getKeybindings } from "../../config/keybindings/keybindings";
import { matchesAppInterrupt, matchesSelectCancel, selectKeyId } from "../../config/keybindings/matchers";
import { editLine, type LineState } from "../../ui/overlays/settings/line-edit";

export interface SchemaWizardResult {
	values: Record<string, unknown>;
	cancelled: boolean;
}

interface Choice {
	readonly value: string;
	readonly label: string;
	readonly description?: string;
}

const SKIP = "__skip__";

function isText(field: WizardField | undefined): boolean {
	return (
		field !== undefined &&
		(field.type === "text" || field.type === "number" || field.type === "array" || field.type === "record")
	);
}

/** Step state for one wizard run. */
export class SchemaDrivenWizard {
	readonly rev = signal(0);
	readonly text = signal("");
	readonly cursor = signal(0);
	readonly selected = signal(0);
	readonly error = signal<string | undefined>(undefined);
	readonly values: Record<string, unknown> = {};
	#index = 0;

	constructor(
		readonly title: string,
		readonly fields: WizardField[],
		private readonly onComplete: (values: Record<string, unknown>) => void,
		private readonly onCancel: () => void,
		private readonly onChange: () => void = () => {},
	) {
		this.#loadField();
	}

	get index(): number {
		return this.#index;
	}

	get field(): WizardField | undefined {
		return this.fields[this.#index];
	}

	get progress(): string {
		return `Step ${Math.min(this.#index + 1, Math.max(1, this.fields.length))} of ${this.fields.length}`;
	}

	/** Choices of the current boolean/enum field, with "Skip" for optional ones. */
	get choices(): Choice[] {
		const field = this.field;
		if (!field) return [];
		const choices: Choice[] =
			field.type === "enum"
				? (field.options ?? []).map(option => ({
						value: option.value,
						label: option.label,
						description: option.description,
					}))
				: field.type === "boolean"
					? [
							{ value: "true", label: "Yes" },
							{ value: "false", label: "No" },
						]
					: [];
		if (field.required || choices.length === 0) return choices;
		return [{ value: SKIP, label: "Skip" }, ...choices];
	}

	/** Route a key through cancellation, selection, submission and text editing. */
	key(key: KeyEvent): boolean {
		if (matchesAppInterrupt(key) || matchesSelectCancel(key)) {
			this.onCancel();
			return true;
		}
		if (!isText(this.field)) {
			const action = selectKeyId(key);
			if (action === "up" || action === "down") {
				const count = this.choices.length;
				if (count > 0) {
					const delta = action === "up" ? -1 : 1;
					this.selected.set((untrack(this.selected) + delta + count) % count);
					return true;
				}
			}
		}
		if (getKeybindings().matches(key, "tui.input.submit") || key.id === "enter" || key.id === "return") {
			this.submit();
			return true;
		}
		const field = this.field;
		if (isText(field)) {
			const next = editLine({ text: untrack(this.text), cursor: untrack(this.cursor) }, key);
			if (next) {
				this.#edit(next);
				return true;
			}
		}
		return false;
	}

	/** Paste into a text field. */
	paste(text: string): void {
		if (!isText(this.field)) return;
		const before = untrack(this.text);
		const at = untrack(this.cursor);
		this.#edit({ text: before.slice(0, at) + text + before.slice(at), cursor: at + text.length });
	}

	/** Accept the current field and move on (or finish). */
	submit(): void {
		const field = this.field;
		if (!field) {
			this.onComplete(this.values);
			return;
		}
		if (isText(field)) {
			const raw = untrack(this.text).trim();
			if (field.required && !raw) {
				this.error.set("This field is required");
				this.#touch();
				return;
			}
			this.error.set(undefined);
			this.values[field.key] = this.#parseValue(field, raw);
		} else if (field.type === "boolean" || field.type === "enum") {
			const choice = this.choices[untrack(this.selected)];
			if (choice && choice.value !== SKIP) {
				this.values[field.key] = field.type === "boolean" ? choice.value === "true" : choice.value;
			}
			this.error.set(undefined);
		}
		this.#advance();
	}

	#edit(next: LineState): void {
		this.text.set(next.text);
		this.cursor.set(next.cursor);
		this.#touch();
	}

	#touch(): void {
		this.rev.set(untrack(this.rev) + 1);
		this.onChange();
	}

	#advance(): void {
		this.#index++;
		while (this.#index < this.fields.length) {
			const next = this.fields[this.#index]!;
			if (next.condition && !next.condition(this.values)) {
				this.#index++;
				continue;
			}
			break;
		}
		if (this.#index >= this.fields.length) {
			this.onComplete(this.values);
			return;
		}
		this.#loadField();
	}

	#loadField(): void {
		const field = this.field;
		this.selected.set(0);
		if (field && (field.type === "boolean" || field.type === "enum")) {
			const value = field.type === "boolean" ? (field.defaultValue ?? false) : field.defaultValue;
			if (value !== undefined) {
				const index = this.choices.findIndex(choice => choice.value === String(value));
				if (index !== -1) this.selected.set(index);
			}
		}
		const initial =
			field?.defaultValue === undefined
				? ""
				: field.type === "array" || field.type === "record"
					? JSON.stringify(field.defaultValue)
					: String(field.defaultValue);
		this.text.set(initial);
		this.cursor.set(initial.length);
		this.error.set(undefined);
		this.#touch();
	}

	#parseValue(field: WizardField, raw: string): unknown {
		switch (field.type) {
			case "number":
				return Number(raw) || 0;
			case "array":
			case "record":
				try {
					return JSON.parse(raw);
				} catch {
					return raw;
				}
			default:
				return raw;
		}
	}
}

function line(text: string, tone?: TspSpan["s"]): JSXNode {
	return jsx("text", { spans: tone ? [{ s: tone, t: text }] : [{ t: text }], wrap: "word" });
}

/** Draw the current field of `model` inside a sheet. */
export function SchemaDrivenWizardView(props: { readonly model: SchemaDrivenWizard }): JSXNode {
	const model = props.model;
	const fieldView = (): JSXNode[] => {
		model.rev();
		const field = model.field;
		if (!field) {
			return [line("Schema error: no fields to display. Check provider configuration.", "error")];
		}
		const choices = model.choices;
		const label: JSXNode[] = [line(field.label, "accent")];
		if (field.description) label.push(line(field.description, "muted"));
		const parts: JSXNode[] = [jsx("col", { key: "label", gap: "xs", children: label })];
		if (field.type === "object") {
			parts.push(line("Nested object configuration not yet supported in wizard", "warning"));
		} else if (choices.length > 0) {
			parts.push(
				jsx("list", {
					key: "choices",
					selected: () => {
						model.rev();
						return String(untrack(model.selected));
					},
					children: choices.map((choice, index) =>
						jsx("item", { key: String(index), label: choice.label, detail: choice.description }),
					),
				}),
			);
		} else {
			parts.push(
				jsx("input", {
					key: "field",
					prompt: "> ",
					text: () => {
						model.rev();
						return untrack(model.text);
					},
					cursor: () => {
						model.rev();
						return untrack(model.cursor);
					},
					sendable: false,
				}),
			);
		}
		const error = untrack(model.error);
		if (error) parts.push(line(`✗ ${error}`, "error"));
		parts.push(line(model.progress, "muted"));
		parts.push(
			line(
				field.required
					? "[Enter to continue, Esc to cancel]"
					: "[Enter to continue, Esc to cancel, optional field]",
				"muted",
			),
		);
		return parts;
	};
	return jsx("col", {
		role: "omp.providerWizard.field",
		onKey: (key: KeyEvent) => model.key(key),
		onPaste: (paste: PasteEvent) => {
			model.paste(paste.text);
			return true;
		},
		children: fieldView,
	});
}
