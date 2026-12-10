/**
 * On Windows `bun install -g` cannot overwrite the addon a running `omp` holds open, keeps the old binary
 * next to the new ESM wrapper, and the next launch throws `<sym> is not a function`. So the loader stages
 * `nativeDir/<addon>` into the per-version cache and probes the staged copy first, on Windows node_modules
 * installs only.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
	cleanupStaleNativeVersions,
	initLoaderContext,
	nativeCacheHolders,
	prepareNativeVersionDir,
	resolveLoaderCandidates,
	shouldStageNodeModulesAddon,
	validateLoadedBindings,
} from "../native/loader-state.js";
import {
	VERSION_STAMP_MAGIC,
	VERSION_STAMP_SIZE,
	bindingsHaveReleaseIdentity,
	bindingsReleaseVersion,
	containsVersionStamp,
} from "../native/version-sentinel.js";
import packageJson from "../package.json" with { type: "json" };
import { useTempDirs } from "./helpers/tnatives1";

const winNodeModulesNativeDir = "C:\\Users\\Admin\\node_modules\\@oh-my-pi\\pi-natives\\native";
const tempDir = useTempDirs();

describe("windows native addon staging", () => {
	it.each([
		["a Windows node_modules install", "win32", false, winNodeModulesNativeDir, true],
		// Rebuilds would be shadowed by a stale cache copy.
		["Windows workspace dev", "win32", false, "C:\\Users\\Admin\\dev\\oh-my-pi\\packages\\natives\\native", false],
		// The embedded-addon extractor already populates versionedDir.
		["a Windows compiled binary", "win32", true, winNodeModulesNativeDir, false],
		// bun's atomic rename works elsewhere.
		["linux", "linux", false, "/home/u/proj/node_modules/@oh-my-pi/pi-natives/native", false],
		["darwin", "darwin", false, "/home/u/proj/node_modules/@oh-my-pi/pi-natives/native", false],
	] as const)("staging for %s: %p", (_label, platform, isCompiledBinary, nativeDir, stage) => {
		expect(shouldStageNodeModulesAddon({ platform, isCompiledBinary, nativeDir })).toBe(stage);
	});

	it("probes staged candidates first, then the leaf package, then core nativeDir, never user data", () => {
		const versionedDir = "C:\\Users\\Admin\\.omp\\natives\\15.0.1";
		const userDataDir = "C:\\Users\\Admin\\AppData\\Local\\omp";
		const leafPackageDir = "C:\\Users\\Admin\\node_modules\\@oh-my-pi\\pi-natives-win32-x64";
		const execDir = "C:\\Users\\Admin\\node_modules\\.bin";
		const resolve = (leaf?: string) =>
			resolveLoaderCandidates({
				addonFilename: "pi_natives.win32-x64.node",
				isCompiledBinary: false,
				stageFromNodeModules: true,
				leafPackageDir: leaf,
				nativeDir: winNodeModulesNativeDir,
				execDir,
				versionedDir,
				userDataDir,
			});
		const addon = (dir: string) => path.join(dir, "pi_natives.win32-x64.node");

		// User data is reserved for compiled binaries; npm installs never hold the addon there.
		expect(resolve()).toEqual([versionedDir, winNodeModulesNativeDir, execDir].map(addon));
		expect(resolve(leafPackageDir)).toEqual(
			[versionedDir, leafPackageDir, winNodeModulesNativeDir, execDir].map(addon),
		);
	});

	it("classifies only Windows node_modules paths case-insensitively", () => {
		const leafPackageDir = "/tmp/node_modules/@oh-my-pi/pi-natives-darwin-arm64";
		const uppercaseNativeDir = "/tmp/NODE_MODULES/@oh-my-pi/pi-natives/native";
		const context = (platform: string, nativeDir: string) =>
			initLoaderContext({ platform, isCompiledBinary: false, nativeDir, leafPackageDir });
		const workspace = context("linux", "/tmp/oh-my-pi/packages/natives/native");
		const installed = context("linux", "/tmp/node_modules/@oh-my-pi/pi-natives/native");
		const uppercaseWorkspace = context("linux", uppercaseNativeDir);
		const uppercaseWindowsInstall = context("win32", uppercaseNativeDir);
		const leafCandidate = path.join(leafPackageDir, installed.addonFilename);

		expect(workspace).toMatchObject({ isWorkspaceLoad: true, leafPackageDir: null });
		expect(workspace.candidates).not.toContain(leafCandidate);
		expect(installed).toMatchObject({ isWorkspaceLoad: false, leafPackageDir });
		expect(installed.candidates[0]).toBe(leafCandidate);
		expect(uppercaseWorkspace).toMatchObject({ isWorkspaceLoad: true, leafPackageDir: null });
		expect(uppercaseWorkspace.candidates[0]).toBe(path.join(uppercaseNativeDir, uppercaseWorkspace.addonFilename));
		expect(uppercaseWindowsInstall).toMatchObject({
			isWorkspaceLoad: false,
			leafPackageDir,
			stageFromNodeModules: true,
		});
		expect(uppercaseWindowsInstall.candidates).toContain(
			path.join(leafPackageDir, uppercaseWindowsInstall.addonFilename),
		);
	});

	it("removes only older version directories after the current native version loads", async () => {
		const nativesDir = tempDir("omp-natives-cache-");
		const futureVersion = `${Number.parseInt(packageJson.version, 10) + 1}.0.0`;
		const [staleVersion, freshVersion] = ["15.10.11", "15.10.12"];
		for (const dir of [staleVersion, freshVersion, packageJson.version, futureVersion, "not-a-version"]) {
			await fs.mkdir(path.join(nativesDir, dir));
		}
		await Bun.write(path.join(nativesDir, "README.txt"), "not a version directory");
		await fs.utimes(path.join(nativesDir, staleVersion), new Date(0), new Date(0));
		await fs.utimes(path.join(nativesDir, freshVersion), new Date(0), new Date(0));
		prepareNativeVersionDir(path.join(nativesDir, freshVersion));

		const removed = cleanupStaleNativeVersions({
			nativesDir,
			currentVersion: packageJson.version,
			inUse: () => false,
		});

		expect(removed.map(filePath => path.basename(filePath))).toEqual([staleVersion]);
		expect((await fs.readdir(nativesDir)).sort()).toEqual(
			["README.txt", freshVersion, packageJson.version, futureVersion, "not-a-version"].sort(),
		);
	});

	it("keeps an in-use older release and skips probing it again within the grace period", async () => {
		const nativesDir = tempDir("omp-natives-cache-");
		const versionDir = path.join(nativesDir, "19.4.1");
		await fs.mkdir(versionDir);
		await fs.utimes(versionDir, 0, 0);
		const input = { nativesDir, currentVersion: "19.4.2" };

		expect(cleanupStaleNativeVersions({ ...input, inUse: () => true })).toEqual([]);
		const probed: string[] = [];
		const idle = (dir: string) => {
			probed.push(dir);
			return false;
		};
		expect(cleanupStaleNativeVersions({ ...input, inUse: idle })).toEqual([]);
		expect(probed).toEqual([]);

		await fs.utimes(versionDir, 0, 0);
		expect(cleanupStaleNativeVersions({ ...input, inUse: idle })).toEqual([versionDir]);
		expect(probed).toEqual([versionDir]);
	});

	it.skipIf(process.platform === "win32")("reports the process mapping a cache file until it exits", async () => {
		const versionDir = path.join(tempDir("omp-natives-cache-"), "19.4.1");
		const addon = path.join(versionDir, "embedded-a", `pi_natives.${process.platform}-${process.arch}.node`);
		await Bun.write(addon, "native addon");
		const holder = Bun.spawn(
			[
				process.execPath,
				"--eval",
				`import { openSync } from "node:fs";
				const file = process.argv[1];
				const mapping = Bun.mmap(file, { shared: false });
				// Darwin's lsof can see open descriptors even for a non-image mmap.
				if (process.platform === "darwin") openSync(file);
				console.log("mapped:", mapping[0]);
				await Bun.stdin.text();
				console.log(mapping[0]);`,
				addon,
			],
			{ stdin: "pipe", stdout: "pipe" },
		);
		const output = holder.stdout.getReader();
		try {
			expect(new TextDecoder().decode((await output.read()).value)).toContain("mapped: 110");
			expect(nativeCacheHolders(versionDir).holders).toContain(holder.pid);
		} finally {
			holder.kill();
			await holder.exited;
			output.releaseLock();
		}
		expect(nativeCacheHolders(versionDir).holders).not.toContain(holder.pid);
	});
});

describe("pi-natives version sentinel", () => {
	it("Rust source pairs the release identity export with the post-link stamp slot", async () => {
		// The stale-binary protection `native/loader-state.js` is built on:
		// `scripts/stamp-native-version.ts` writes `package.json#version` into a
		// fixed 64-byte slot after linking, `__piNativesBuildVersion()` reads it
		// back at runtime, and the loader compares it against the package
		// version. The per-release `__piNativesV*` sentinel is gone from the
		// Rust source — the pairing is with the slot, not a versioned export
		// name. Pin that pairing here so release-script regressions fail before
		// they reach CI.
		const libRs = await Bun.file(path.join(import.meta.dir, "../../../crates/natives/src/lib.rs")).text();

		// Release identity: the export the loader's `bindingsReleaseVersion`
		// reads to learn a loaded addon's release.
		const identityMatch = libRs.match(/js_name = "(__piNativesBuildVersion)"/);
		expect(
			identityMatch,
			'Rust release identity `js_name = "__piNativesBuildVersion"` not found in lib.rs',
		).not.toBeNull();
		expect(identityMatch?.[1]).toBe("__piNativesBuildVersion");

		// Stamp emission: the magic linked into the binary (inside the
		// `VERSION_STAMP` placeholder) must be the exact JS constant, and it
		// must occur exactly once — the post-link stamp tool refuses to guess
		// when the magic occurs more than once.
		expect(VERSION_STAMP_MAGIC).toBe("PI_NATIVES_VERSION_STAMP:");
		const magicMatches = libRs.match(/b"PI_NATIVES_VERSION_STAMP:"/g) ?? [];
		expect(magicMatches.length, "The stamp magic must be linked into the binary exactly once").toBe(1);

		// The slot geometry must match the JS helpers and the stamp writer:
		// magic length for `__piNativesBuildVersion`'s read range, slot size for
		// the writer's NUL-padded payload.
		const slotSize = Number(libRs.match(/const VERSION_STAMP_LEN: usize = (\d+)/)?.[1]);
		expect(slotSize, "Rust stamp slot size drifted from the JS `VERSION_STAMP_SIZE` helpers").toBe(
			VERSION_STAMP_SIZE,
		);
		const magicLen = Number(libRs.match(/const VERSION_STAMP_MAGIC_LEN: usize = (\d+)/)?.[1]);
		expect(magicLen, "Rust stamp magic length drifted from the JS `VERSION_STAMP_MAGIC` constant").toBe(
			VERSION_STAMP_MAGIC.length,
		);
		// The runtime reader must skip exactly the magic prefix of the slot.
		expect(libRs).toContain("VERSION_STAMP_MAGIC_LEN..VERSION_STAMP_LEN");

		// The stamp payload — `magic` + `package.json#version` + NUL padding —
		// must fit the slot, or the post-link writer hard-fails.
		const slack = VERSION_STAMP_SIZE - VERSION_STAMP_MAGIC.length - 1;
		expect(
			packageJson.version.length,
			`@oh-my-pi/pi-natives@${packageJson.version} no longer fits the ${VERSION_STAMP_SIZE}-byte stamp slot`,
		).toBeLessThanOrEqual(slack);
	});
	it("compiled .node binary carries the stamp and release identity for the package version", async () => {
		// Catches the stale-binary problem: after a version bump, the Rust
		// source is correct but the `.node` on disk may still be from a previous
		// build. The JS loader validates the post-link stamp at load time, so
		// the same check on the disk bytes fails here instead of shipping as a
		// startup error or a later `<sym> is not a function` crash.
		const platformTag = `${process.platform}-${process.arch}`;
		// Find the binary for the current platform. x64 has -modern and -baseline
		// variants; other arches use a single unqualified name.
		const nativeDir = path.join(import.meta.dir, "../native");
		const candidates =
			process.arch === "x64"
				? [
						path.join(nativeDir, `pi_natives.${platformTag}.node`),
						path.join(nativeDir, `pi_natives.${platformTag}-modern.node`),
						path.join(nativeDir, `pi_natives.${platformTag}-baseline.node`),
					]
				: [path.join(nativeDir, `pi_natives.${platformTag}.node`)];
		for (const candidate of candidates) {
			const exists = await Bun.file(candidate).exists();
			if (!exists) continue;
			// The disk bytes must carry the stamp for exactly this package
			// version (`containsVersionStamp` is what the loader's
			// `validateLoadedBindings` greps the same file for). A binary from an
			// older release fails here: its stamp names the old version, and
			// pre-stamp binaries carry no stamp at all.
			const byteMatches = await Bun.file(candidate).bytes();
			expect(
				containsVersionStamp(byteMatches, packageJson.version),
				`${candidate} does not carry the ${VERSION_STAMP_MAGIC}${packageJson.version} stamp. ` +
					"The binary is stale — rebuild with: bun --cwd=packages/natives run build",
			).toBe(true);

			// Try to load directly — this is exactly what the loader does.
			let addon: Record<string, unknown>;
			try {
				addon = require(candidate) as Record<string, unknown>;
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				throw new Error(
					`Failed to load ${candidate}: ${message}\n` +
						"The .node file may be corrupted or built for a different platform. " +
						"Rebuild with: bun --cwd=packages/natives run build",
				);
			}
			// The release identity must be present and must agree with the
			// package version — the same pair of checks
			// `bindingsReleaseVersion`/`bindingsHaveReleaseIdentity` feed the
			// loader's stamp validation.
			expect(
				bindingsHaveReleaseIdentity(addon),
				`${candidate} does not identify its release (no \`__piNativesBuildVersion\` export or legacy \
sentinel).`,
			).toBe(true);
			expect(
				bindingsReleaseVersion(addon),
				`${candidate} reports another release than @oh-my-pi/pi-natives@${packageJson.version}. ` +
					"The binary is stale — rebuild with: bun --cwd=packages/natives run build",
			).toBe(packageJson.version);
			// And the loader's own validation must accept it — identical inputs,
			// identical verdict to a release install.
			expect(() =>
				validateLoadedBindings({ isWorkspaceLoad: false, packageVersion: packageJson.version }, addon, candidate),
			).not.toThrow();
			return; // one match is enough
		}
		throw new Error(
			`No native addon binary found for ${platformTag}. Rebuild with: bun --cwd=packages/natives run build`,
		);
	});
});
