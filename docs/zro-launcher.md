# Launching OWP through Zro

[Zro](https://zro.moonmath.ai) (`npm i -g @moonmath-ai/zro`) is a launcher that opens
a coding agent on a private inference endpoint. It owns the whole agent config: on
every launch it writes an isolated temp `HOME` plus `~/.omp/agent/{config.yml,
zro.yml,models.yml}` describing a `zro` provider, then spawns the agent as a child
with that env. Session files are deleted when the agent exits.

This doc is how OWP is launched through it, and why the fork needs no launcher of
its own.

## No separate binary, no launcher script

`zro` spawns whatever its tool catalog names. The `omp` entry in
`dist/catalog.js` of the `zro` package is:

```js
{ id: "omp", label: "Oh My Pi", aliases: ["oh-my-pi", "ohmypi"],
  executable: "omp", installer: { url: "https://omp.sh/install", … } }
```

There is no `--executable` override and no config file to redirect the executable,
so the only lever is `PATH`: the command literally named `omp` must be OWP.

The fork's build already emits that name. `packages/coding-agent/scripts/
build-binary.ts` writes `dist/owp` **and** a byte-identical `dist/omp`, with the
comment "Keep dist/owp and dist/omp in sync so both binary names stay functional".
So OWP is launched by its own compiled binary — `dist/omp` is not a wrapper, a
copy installed elsewhere, or a shim script.

## Setup

```bash
# build both binary names (mise.toml pins bun 1.4.3; run from the repo root)
cd packages/coding-agent && bun run build

# point the name zro spawns at the fork binary
ln -sfn "$PWD/dist/omp" ~/.local/share/mise/shims/omp   # wins PATH on this machine
ln -sfn "$PWD/dist/omp" ~/.local/bin/omp                 # fallback entry
```

Then:

```bash
zro login --api-key <key>
zro omp -m <model>          # e.g. zai-org/glm-5.3-flash
zro omp -m <model> --dry-run   # secret-safe preview of the launch plan
```

`zro omp -m <model> -- --help` forwards native OWP flags after `--`.

### Which PATH entry wins

On this machine `~/.local/share/mise/shims` is prepended to `PATH`
(`~/.bashrc` line 190, after `~/.local/bin` at line 189), so the shim symlink is
the entry that must point at the fork. Pointing only `~/.local/bin/omp` at the
fork is **not** sufficient — the mise `omp` shim shadows it.

If that shim is a mise *version* shim rather than a plain symlink, it will fail
with `mise ERROR No version is set for shim: omp` and `zro` will launch nothing.
Replace the symlink target as above; it was an orphan with no backing version.

## What Zro writes, and what OWP reads

`zro`'s `omp` adapter (`dist/engine/tools/omp.js` in the `zro` package) produces:

| File | Contents | OWP reads it via |
| --- | --- | --- |
| `<agentDir>/config.yml` | sanitized copy of the user's safe keys only | `MAIN_CONFIG_FILENAMES[0]` |
| `<agentDir>/zro.yml` | `enabledModels: [zro/*]`, all `modelRoles` pinned to the selected model, telemetry/autoQA/update suppression | `PI_CONFIG_FILES` overlay |
| `<agentDir>/models.yml` | provider `zro`: `baseUrl`, `api: openai-completions`, `apiKey: ZRO_API_KEY`, per-model `thinking.mode: effort` | `models.yml` loader |
| `<agentDir>/mcp.json` | Zro MCP server, bearer injected from env | `getMCPConfigPath("user")` |

Env it passes: `HOME`, `XDG_{CONFIG,DATA,STATE,CACHE}_HOME`, `PI_CONFIG_DIR=.omp`,
`PI_CODING_AGENT_DIR`, `PI_CONFIG_FILES`, `ZRO_API_KEY`, plus `OMP_PROFILE=""`,
`PI_AUTO_QA=0`, `OTEL_SDK_DISABLED=true`, `DO_NOT_TRACK=1`.

All of those are OWP's own documented knobs — no fork code is required to accept
a Zro launch. One fork fix *is* required; see below.

## The one required fork fix: `enabledModels` globs

Zro pins `enabledModels: ["zro/*"]`. Gateway model ids routinely carry a slash
(`zai-org/glm-5.3-flash`, `deepseek-ai/deepseek-v4-flash`), so a model selector is
`zro/zai-org/glm-5.3-flash` — three path segments. `matchingGlobModels` built a
`Bun.Glob` whose star is single-segment, so `zro/*` matched **nothing**:
`resolveAllowedModels` returned an empty scope and startup aborted with

```
No model available matching enabledModels (zro/*) with usable credentials.
```

The message blames credentials, but the provider's key was present and valid. The
actual cause is the glob. `packages/coding-agent/src/config/model-resolver.ts`
now flattens the model-id separator before applying the star, keeping
provider-scoping (`deepseek-*` still matches only `aiand` models, not `zro` ones).

Regression coverage lives in `packages/coding-agent/test/model-resolver.test.ts`
under `describe("filterAvailableModelsByEnabledPatterns")`.

## Dev loop

`OWP_DEV=1` runs from source (`packages/coding-agent/src/cli.ts`) instead of the
compiled binary. That is a `bin/owp` behaviour and is irrelevant to `zro`, which
always executes the binary `PATH` gives it. To test a source change through Zro,
rebuild `dist/omp` first, or point the symlink at `bin/owp` temporarily.

## Cost accounting

Zro reports every model at `cost: { input: 0, output: 0, … }` (its own pricing is
subscription-based), so OWP's session cost totals read as $0 through this route.
That is Zro's numbers reaching OWP unchanged, not a fork bug.
