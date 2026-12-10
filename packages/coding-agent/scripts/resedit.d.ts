// Minimal ambient types for `resedit` (not installed in this workspace).
// Declares only what windows-branding.ts uses.
declare module "resedit" {
	interface ResourceEntry {
		readonly id: number;
		readonly lang: number;
	}

	interface IconFile {
		readonly icons: readonly { readonly data: Uint8Array }[];
	}

	export const Data: {
		readonly IconFile: {
			from(data: ArrayBuffer): IconFile;
		};
	};

	export class NtExecutable {
		static from(data: Uint8Array): NtExecutable;
		generate(): ArrayBuffer;
	}

	export class NtExecutableResource {
		static from(exe: NtExecutable): NtExecutableResource;
		readonly entries: ResourceEntry[];
		outputResource(exe: NtExecutable): void;
	}

	interface VersionInfoEntry extends ResourceEntry {
		getAllLanguagesForStringValues(): readonly number[];
		setStringValues(language: number, values: Readonly<Record<string, string>>): void;
		setFileVersion(version: string): void;
		setProductVersion(version: string): void;
		outputToResourceEntries(entries: ResourceEntry[]): void;
	}

	export const Resource: {
		readonly IconGroupEntry: {
			fromEntries(entries: readonly ResourceEntry[]): readonly ResourceEntry[];
			replaceIconsForResource(
				entries: ResourceEntry[],
				id: number,
				lang: number,
				icons: readonly Uint8Array[],
			): void;
		};
		readonly VersionInfo: {
			fromEntries(entries: readonly ResourceEntry[]): readonly VersionInfoEntry[];
		};
	};
}
