---
name: sync-upstream
description: Rebase oh-wiblo-pi (owp) fork/main against oh-my-pi (omp) upstream/main. Handles conflict resolution automatically for trivial cases and escalates semantic conflicts. Read this skill before running forklift sync.
---
<!-- forklift v1 -->

# Sync Upstream (owp ← omp)

Rebase `fork/main` against `upstream/main` (omp). Run `forklift sync` to execute. This skill provides the knowledge you need to resolve conflicts correctly during the rebase.

## Script

```bash
forklift sync
```

Git operations run through the command above. You resolve conflicts using the decision tree below, then signal the script to continue or abort.

## Conflict Walk

Read a conflict from git's three-way index, not from the conflict-marker file: markers hide which side changed what and cannot show what the two sides share.

**Before the rebase starts**, reconcile the branch picture against what the registry claims — this is the macro intent every per-commit decision below serves:

```bash
git diff --stat upstream/main...main
```

**Extract the three stages** of each conflicted path into a scratch directory (keep the extension — parsers key on it):

```bash
p=<conflicted-path>; ext=${p##*.}; d=$(mktemp -d)
git ls-files -u -- "$p"                 # which stages actually exist
git show :1:"$p" > "$d/base.$ext"       # common ancestor
git show :2:"$p" > "$d/ours.$ext"       # so-far-rebased series, starting from omp
git show :3:"$p" > "$d/theirs.$ext"     # the fork commit being replayed
```

During a rebase the roles swap: `:2:` (ours) is the rebased series, `:3:` (theirs) is your feature commit.

**Missing stages.** For add/add, delete/modify and rename conflicts a stage is absent — `git ls-files -u` lists only the stages git holds. Read an absent stage as an empty file and take the decision tree's semantic branch (escalate); never reconstruct the missing side from marker text.

**Read each side against base:**

```bash
git diff --no-index --color=never "$d/base.$ext" "$d/ours.$ext"    # upstream's change
git diff --no-index --color=never "$d/base.$ext" "$d/theirs.$ext"  # the feature's change
```

`--no-index` exits 1 when the files differ — the normal case, not an error.

This fork registers `difftastic` as its structural reader (`harness.checks.semantic_drift.tool: difftastic`). Prefer it: it reports syntax-level change and hides upstream reformatting.

```bash
difft --color never "$d/base.$ext" "$d/ours.$ext"
difft --color never "$d/base.$ext" "$d/theirs.$ext"
```

**Prerequisites.** `difft` is not on PATH by default — confirm it through the fork's mise setup before the first read, and confirm the language tooling the fork's own verification needs while you are there (`bun check` fails on a missing language server just as surely as the diff fails on a missing binary):

```bash
mise exec -- difft --version
```

When it is absent, add it to the fork's `mise.toml` `[tools]` as `"github:Wilfred/difftastic" = "latest"` (GitHub releases index; pin an exact tag such as `= "0.71.0"` when reproducibility matters) and run `mise install`; the same `[tools]` block is where a fork pins the language servers, formatters and test runners its `bun check` / `bun test` need. Re-render the skill after adding the key.

`difft` carries its own tree-sitter grammars, so no per-language parser install is required for the languages it supports; a file it cannot parse degrades to a plain line diff, so treat output with no structure as line-based.

`difft` is a read-only analyst — its output is analysis, never a patch; do not write it to the file, and never treat it as proof the result compiles.

**Noise filter.** When `base → ours` differs from base only in whitespace or reformatting, the hunk is a formatter artifact, not a semantic clash: keep the feature's content from `:3:`, skip ESCALATE, and prove it by compiling. When `base → ours` carries a real change to a file listed in § Owned Symbols, it is a MERGE PATH conflict: take upstream's structure and graft the named symbols into it.

**Gate each paused commit.** After resolving one commit's conflicts and before `git rebase --continue`, run the protecting tests of every feature whose owned paths you just touched:

```bash
bun test <protecting_tests for the touched features>
```

A red test here names the resolution that broke the feature; waiting for the end-of-rebase suite attributes the break to dozens of commits.

## Conflict Resolution Decision Tree

When the script reports a conflict, apply this logic in order:

```
1. Is the file in the owp feature registry (§ Feature Stack)?
   YES → prefer ours; adapt to upstream's shape if needed; verify compilation
   IMPACT: Keeps the feature alive. RISK: Misses upstream bug-fixes or refactors.
   MITIGATION: After resolve, diff against upstream to see excluded changes.

2. Is upstream's change a rename/refactor of a symbol we call?
   YES → update our callsite to the new name/signature; verify compilation
   IMPACT: Feature survives with updated imports. No functional loss.

3. Is upstream's change altering the *semantics* of an interface we depend on?
   (changed return contract, removed a mode, restructured data flow)
   YES → ESCALATE: "upstream changed X which feature Y depends on — adapt or drop?"
   IMPACT: No automatic choice is safe. Preferring upstream breaks our feature;
           preferring ours risks building on a deprecated contract.

4. Is the file in the omp intentional-divergence list (§ Upstream Divergences)?
   YES → prefer upstream (we intentionally don't own it)
   IMPACT: Intentional loss of any owp modifications. If unexpected, the file
           may have been incorrectly classified — add it to the registry.

5. MERGE PATH (manual, for shared files with upstream shape changes):
   - Take upstream structure.
   - Graft our owned symbols from § Owned Symbols into the new shape.
   - Verify compilation. Use when upstream's change is structural, not semantic.

  6. DEFAULT → prefer upstream; verify our feature still compiles
     IMPACT: Benefit from upstream's work. RISK: Our feature may need import fixes.

  7. Did upstream delete an entire package that our features depend on?
     YES → port the package source into an appropriate local module tree,
           create a barrel index.ts, update all imports (source + test).
     IMPACT: Preserves feature. RISK: Future upstream changes to the original
             package must be manually backported.
     MITIGATION: Add the ported module directory to the Feature Stack.
  ```

> **Empty commits during rebase:** If a commit from owp becomes empty during rebase, git drops it silently. This happens when upstream independently applied the same bug fix. The sync script warns about dropped commits after a successful rebase; if you see one, verify its change is present in upstream's code before proceeding.

**Shape conflict** (auto-resolve): renamed field, reorganized function, moved import path.
**Semantic conflict** (escalate): different behavior for same operation, incompatible assumptions, feature overlap.

## Upstream-Deleted Module Protocol

When upstream deletes an entire package or module that OWP features depend on, the decision tree step 7 handles porting. This section refines that with lessons from the `packages/hashline/` migration.

### Categorize the deleted module

| Category | Definition | Action |
|----------|-----------|--------|
| **Dead stub** | No live consumers, no-op implementation, only barrel re-export | Delete file, remove barrel re-export, verify compilation |
| **No-op stub with consumers** | Live callers exist but implementation is empty/returns default | Keep stub, add to "Upstream-deleted module stubs" feature registry entry, consider promotion |
| **Real implementation** | Full forked code with active consumers | Port to workspace package or local module tree, add to feature registry |
| **Re-export stub** | Only re-exports upstream symbols, no added value | Search for symbol usage *through the re-export* before deleting; prefer direct import |

### Porting workflow (real implementation)

1. **Check for upstream replacement.** Is there a published package (e.g., `@oh-my-pi/hashline`)? If yes, prefer migrating imports to it rather than maintaining a vendored copy.
2. **Resolve cross-package imports.** If the module imports from coding-agent paths (e.g., `../edit/file-read-cache`), extract minimal interfaces or create local adapters so the package has no reverse dependency into coding-agent.
3. **Restore workspace membership.** Upstream deletion may remove the package from root `package.json` workspaces. Add it back. Create `package.json` if missing.
4. **Fix named imports / aliases.** Upstream packages may use different export names (e.g., `MismatchError` vs `HashlineMismatchError`). Create a small compat module (`hashline-compat.ts`) for production-used aliases. Update test-only aliases to upstream names.
5. **Migrate all imports.** Bulk-replace vendored path → package import across source and test files. Watch for barrel re-exports.
6. **Copy bundled assets.** If the module imports `.lark` grammar or `.md` prompts via `with { type: "text" }`, verify the upstream package bundles them. If not, copy to a stable location owned by the consuming feature.
7. **Verify compilation and tests.** Run `bun run check:types` in affected packages and relevant unit tests.
8. **Register in feature registry.** Add the ported module path to the Feature Stack and update the divergence entry if one existed.

### Common mistakes

- **Forgetting barrel re-exports.** Removing a stub file but leaving `export * from "./deleted"` in `index.ts` causes `TS2307` errors.
- **Perl array interpolation.** Bulk `perl -pi -e 's/.../.../g'` on `@oh-my-pi/hashline` eats the `@` because perl interpolates it as an array. Escape: `perl -pi -e 's|\.\./hashline|@oh-my-pi/hashline|g'`.
- **Missing workspace entry.** `packages/hashline/` exists but `package.json` workspaces doesn't list it → Bun install ignores it.
- **Duplicate exports.** After migration, both the new package and an old compat re-export may export the same symbol, causing TS conflicts. Remove redundant re-exports.

## Test Compilation Patterns

When upstream deletes symbols that tests reference, use these canonical patterns
(in order of preference):

1. **Deleted import → local stub.** Add a `const` or `function` stub at the top
   of the test file rather than modifying the source module.
2. **Deleted property → cast to `any`.** `(obj as any).prop` or
   `(obj as any)["prop"]` for settings/schema properties upstream removed.
3. **Method signature mismatch on stubs.** If upstream replaced a real function
   with a no-op stub, widen the stub signature to `..._args: unknown[]` to keep
   tests compiling.
4. **Duplicate variable declaration.** Rename the second declaration
   (e.g. `result` → `result2`) rather than reordering blocks.
5. **Relative path mismatch.** Test files at `packages/*/test/**/` use
   `../src/` for sibling imports, not `../../src/`.

## History Rewrites (reorganize-history) — Safety Rules

The 2026-09-21 rebuild is the cautionary case: it was a *tree* graft, not a patch
replay, and it silently disconnected at least ten capabilities. The source files
survived; the wiring did not. `.pi` discovery kept its module but lost its single
`import "./pi"`, ask mode kept its guard helpers but lost every call site,
`session_directory` vanished from the tree entirely, and `switch_mode` stayed
registered while nothing could dispatch it. Nineteen follow-up "repair" commits
were needed to claw back part of it.

Rules for any history rewrite (`reorganize-history`, topical rebase, squash-and-regroup):

1. **Replay patches, never graft trees.** `git rebase -i` squash, or
   `reset --soft` + staged re-commits. Building a new tree from a snapshot and
   recommitting it drops wiring the snapshot's owner never recorded.
2. **Snapshot first, and write the pre-rewrite head into `sync-state.json`
   *before* starting.** Afterwards the reflog is your only undo.
3. **Group by file overlap, not by topic.** The rebase cost is one resolution per
   (fork commit × conflicted file); grouping so each shared file is touched by
   exactly one commit is what reduces work. Topic grouping alone changes nothing
   about the number of hunks.
4. **Run `--verify` after, and require import liveness to be clean.** A rewrite
   that leaves an owned source with zero importers has not preserved that feature,
   no matter how the diff looks.
5. **Rebaseline `expected_fork_commit_count` only after verify passes**, then
   regenerate SKILL.md.

## Guidelines for New Features

The biggest determinant of rebase difficulty is how many lines a feature injects into shared
upstream files — especially `sdk.ts`. Features that own their own files rebase cleanly.
Features that scatter inline additions through `createAgentSession()` conflict on every sync.

### Design principles

1. **Own your files.** Put feature logic in new files under `src/modes/`, `src/config/`, or
   `src/capability/`. Import and call from the minimum number of shared callsites. Files you
   own entirely survive rebases with zero conflicts.

2. **Minimize sdk.ts contact surface.** If you must touch `createAgentSession()`:
   - Prefer adding one field to an options object or constructor over inline logic
   - Prefer a single import + single call over scattered inline additions
   - Prefer reading state lazily from `session` or `settings` at call time over threading
     values through intermediate functions
   - Each separate insertion point in sdk.ts = one potential conflict hunk per sync

3. **Extend, don't fork, shared types.** If upstream has `StatusLineSegmentId`, add your
   literal to the union — don't create a parallel type. If upstream has `ProviderDiscoverySchema`,
   add your literal to the existing Type.Union — don't create a separate schema. This gives you
   one small conflict hunk ("add entry to list") instead of a structural divergence.

4. **Use the extension/hook system when it exists.** Upstream's extensibility system
   (`extensionRunner`, hooks, event handlers) is designed for exactly this. When possible,
   implement features as extensions rather than core modifications.

5. **Register symbols immediately.** When your feature touches a shared file, update
   `feature-registry.yaml` in the same commit. Then regenerate SKILL.md with `forklift render`
   so the Owned Symbols tables stay current. Don't wait for the next sync to discover the gap.

### Contact surface audit

Before merging a new feature commit, audit its sdk.ts diff:
- Count the number of separate insertion/modification hunks
- If > 2 hunks, consider whether the logic can be moved to a dedicated file
- If the feature adds a parameter to `rebuildSystemPrompt` or `buildSystemPromptInternal`,
  consider whether the value can be read from `session` or `settings` instead of threaded

## Post-Rebase Bookkeeping

- **Review promotion candidates.** Check if any no-op stubs now have sufficient implementation need to be promoted to real code.
- **Fork Features table.** `generate-skill-md.ts` refreshes the Fork Features table in `docs/maintaining-owp-fork.md` from git history. It also rewrites SKILL.md from the legacy template — re-run `forklift render` afterwards so the skill stays forklift-managed.

## Tag Strategy (Remote Backup)

Use `--tag` to create lightweight annotated tags as remote backups of known-working states. These tags are pushed to origin when combined with `--push` and `--follow-tags`.

### Tag format

| Tag | Commit | Created | Purpose |
|-----|--------|---------|---------|
| `sync/base/YYYY-MM-DD` | pre-sync HEAD | Before rebase starts | Rollback point if sync fails or introduces regressions |
| `sync/YYYY-MM-DD` | post-sync HEAD | After rebase + typecheck pass | New known-working state after successful sync |
| `sync/YYYY-MM-DD-N` | — | Collision handling | If multiple syncs land on the same day, `-N` suffix increments |

### Usage

```bash
# Full sync with tags and push
forklift sync --push --tag

# Tags created locally; push separately
forklift sync --tag
# ... later ...
git push origin main --force-with-lease --follow-tags
```

### Why tags instead of just sync-state.json?

- `sync-state.json` lives at `~/.omp/sync-state.json` — lost if the machine is replaced
- Tags on origin survive independently of local state
- Tags survive `git gc` and reflog expiry better than loose refs
- Easy historical diff: `git log --oneline sync/2026-06-01..main`

### Rollback with tags

If a pushed sync introduces regressions:

```bash
# Find the last good pre-sync tag
git tag -l 'sync/base/*' | sort | tail -1
# Reset to it
git reset --hard sync/base/2026-06-01
# Force push the rollback
git push origin main --force-with-lease
```

## Post-Rebase Checklist

After all conflicts are resolved and compilation passes, perform these bookkeeping steps before force-pushing:

- **Converge the commit count and the generated docs in one step.** Run
  ```bash
  forklift sync --rebaseline
  ```
  It records the fork's commit count in `.forklift/registry.yaml`, re-renders every generated
  artifact the registry describes (SKILL.md, `AGENT.md`, the fork-commits table in
  `docs/maintaining-owp-fork.md`), and lands them as one atomic commit — the count it records is the value the
  range will have once that commit lands, so `forklift doctor` check 5 passes afterwards.
  Do **not** hand-edit `expected_fork_commit_count` and do **not** re-render into a second
  commit: the count is self-referencing, and a second render leaves the fork doc one behind.
  If you already committed something by hand, run `forklift sync --rebaseline-only` — it
  converges the bookkeeping without fetching or rebasing.
- **Update feature registry.** If new files were added, removed, or moved, update `.forklift/registry.yaml` and re-run the rebaseline above (it re-renders).
- **Update divergence list.** If a previously divergent file is now owned by owp, update both lists.

## Feature Stack

These are owp-owned files. Conflicts here prefer ours unless upstream's change is semantic.

| Feature | Owned files |
|---------|------------|
| Settings layering (project/global scope + revert) | `packages/coding-agent/src/config/settings-defs.ts`, `packages/coding-agent/src/config/settings-ui.ts`, `packages/coding-agent/src/config/settings.ts` |
| Identity | `README.md` |
| Ask mode | `packages/coding-agent/src/modes/ask-mode/`, `packages/coding-agent/src/prompts/system/ask-mode-context.md`, `packages/coding-agent/src/session/agent-session.ts`, `packages/coding-agent/src/slash-commands/builtin-registry.ts` |
| switch_mode tool | `packages/coding-agent/src/modes/mode-state.ts`, `packages/coding-agent/src/prompts/tools/switch-mode.md`, `packages/coding-agent/src/tools/index.ts`, `packages/coding-agent/src/tools/switch-mode.ts` |
| Debug mode | `packages/coding-agent/src/modes/debug-mode/`, `packages/coding-agent/src/prompts/system/debug-mode-context.md`, `packages/coding-agent/src/session/agent-session.ts`, `packages/coding-agent/src/slash-commands/builtin-registry.ts` |
| Local discovery + two-level scan | `packages/coding-agent/src/discovery/helpers.ts`, `packages/coding-agent/src/discovery/index.ts`, `packages/coding-agent/src/discovery/pi.ts` |
| Skill grouping | `packages/coding-agent/src/capability/skill.ts`, `packages/coding-agent/src/modes/components/extensions/state-manager.ts` |
| ACP: session role model cycle | `packages/coding-agent/src/modes/acp/acp-agent.ts` |
| baseUrl resolution | `packages/coding-agent/src/config/model-registry.ts` |
| enabledModels glob matches slash-bearing model ids | `packages/coding-agent/src/config/model-resolver.ts`, `packages/coding-agent/test/model-resolver.test.ts` |
| Zro gateway launch via the omp binary name | `docs/zro-launcher.md` |
| openai-compatible discovery | `packages/coding-agent/src/config/model-registry.ts` |
| disableStrictTools escape hatch | `packages/ai/src/providers/anthropic.ts`, `packages/ai/src/types.ts`, `packages/coding-agent/src/config/model-registry.ts` |
| Google search provider | `packages/coding-agent/src/config/settings-schema.ts`, `packages/coding-agent/src/web/search/providers/google-ai.ts`, `packages/coding-agent/src/web/search/providers/google.ts` |
| SerpAPI search provider | `packages/ai/src/stream.ts`, `packages/coding-agent/src/web/search/provider.ts`, `packages/coding-agent/src/web/search/providers/serpapi.ts`, `packages/coding-agent/src/web/search/types.ts` |
| Fork web engines reachable through the catalog role chain | `packages/coding-agent/src/web/search/provider-types.ts`, `packages/catalog/src/compat/rules/providers/web.kdl` |
| Plan mode /plan load | `packages/coding-agent/src/modes/ask-mode/bash-readonly.ts`, `packages/coding-agent/src/modes/ask-mode/tool-guard.ts`, `packages/coding-agent/src/plan-mode/state.ts`, `packages/coding-agent/src/slash-commands/builtin-registry.ts` |
| Plan storage project path fix | `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/src/modes/interactive-mode.ts`, `packages/coding-agent/src/plan-mode/approved-plan.ts`, `packages/coding-agent/src/plan-mode/resolve-handler.ts`, `packages/coding-agent/src/plan-mode/storage.ts` |
| Provider onboarding wizard | `packages/coding-agent/src/modes/components/provider-onboarding-wizard.ts` |
| Install-binary custom command | `packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/` |
| @mariozechner/* loader aliases | `packages/coding-agent/src/extensibility/custom-commands/loader.ts`, `packages/coding-agent/src/extensibility/extensions/loader.ts`, `packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts` |
| History reorganization tooling |  |
| Test filter scope fix | `packages/coding-agent/test/utils/filter-user-extensions.ts` |
| Unified agent mode cycle (alt+k) | `packages/coding-agent/src/config/keybindings/app-keybindings.ts`, `packages/coding-agent/src/config/settings-schema.ts`, `packages/coding-agent/src/modes/controllers/input-controller.ts` |
| Session directory event + jiti loader + authHeader fix | `packages/coding-agent/src/extensibility/extensions/loader.ts`, `packages/coding-agent/src/sdk.ts`, `packages/coding-agent/src/session/auth-broker-config.ts`, `packages/coding-agent/src/session/prewalk.ts` |
| Cache write token tracking + bin/owp switcher | `bin/owp`, `docs/cache-token-tracking.md`, `packages/ai/src/providers/openai-completions.ts` |
| Use jiti with virtualModules in custom command loader | `packages/coding-agent/src/extensibility/custom-commands/loader.ts` |
| Fix isBunBinary in compiled binary | `packages/utils/src/env.ts` |
| Build dist/owp as primary output | `packages/coding-agent/scripts/build-binary.ts` |
| Compiled-binary boot fixes (bytecode ESM + addon archive extraction) | `packages/coding-agent/scripts/compile-binary.ts`, `packages/natives/native/loader-state.js` |
| Fix plan-mode approval UI + omp bin entry + ETXTBSY fix | `packages/coding-agent/package.json`, `packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts`, `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/test/tools/bash-interceptor.test.ts` |
| Google search provider + hashline recovery + mode fixes | `.omp/extensions/pi-peon/`, `.omp/skills/owp-developer/`, `packages/coding-agent/src/modes/interactive-mode.ts`, `packages/coding-agent/src/web/search/index.ts`, `packages/coding-agent/src/web/search/providers/base.ts`, `packages/coding-agent/src/web/search/providers/google-selectors.json` |
| Upstream-deleted module stubs | `packages/coding-agent/src/tools/approval.ts`, `packages/coding-agent/src/tools/output-schema-validator.ts`, `packages/utils/src/sanitize-text.ts` |
| sync-upstream skill and script | `.forklift/registry.yaml`, `.omp/rules/owp-feature-registry.md` |
| feature-checklist extension | `.omp/extensions/feature-checklist.ts`, `.omp/extensions/owp-checklist.generated.ts` |
| Restore-hint sentinel path in pi-utils | `packages/utils/src/dirs.ts` |
| Cast node Blob to Web Blob for tsgo | `packages/utils/src/stream.ts` |
| mise.toml + native rebuild docs | `mise.toml` |
| Bazel build config (hermetic PATH, crate annotations) | `.bazelrc`, `MODULE.bazel`, `MODULE.bazel.lock` |
| Add .gitnexus, .claude/, CLAUDE.md to .gitignore | `.gitignore` |
| Deduplicate slash command autocomplete | `packages/coding-agent/src/modes/interactive-mode.ts` |
| Add serpapi, gemini, codex to settings-defs |  |
| Add /refresh-models slash command | `packages/coding-agent/src/slash-commands/builtin-registry.ts` |
| MiMo-Code edit mode | `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/edit/index.ts`, `packages/coding-agent/src/edit/modes/mimo.ts`, `packages/coding-agent/src/utils/edit-mode.ts` |
| Archive skill-group-toggle openspec spec | `openspec/specs/skill-group-toggle/spec.md` |
| Rediscover skills on /new after ECC toggles | `packages/coding-agent/src/capability/skill.ts`, `packages/coding-agent/src/config/settings-schema.ts`, `packages/coding-agent/src/sdk.ts`, `packages/coding-agent/src/session/agent-session.ts` |
| Native bridge for code summaries (crates/pi-natives) | `crates/pi-natives/src/summary.rs` |
| OWP workspace and plans | `.omp/extensions/`, `.omp/plans/`, `.omp/rules/`, `.omp/settings.json` |
| OWP Claude workspace | `.claude/` |
| OWP skills | `.omp/skills/google-ai-research/`, `.omp/skills/onboard-provider/`, `.omp/skills/owp-developer/`, `.omp/skills/skill-installer/`, `.omp/skills/tmux-debug/` |
| OWP commands | `.omp/commands/fix-issues.md`, `.omp/commands/release.md`, `.omp/commands/review-prs.md`, `.omp/commands/triage.md` |
| OWP spec docs | `openspec/config.yaml`, `openspec/specs/ask-mode/`, `openspec/specs/debug-mode/`, `openspec/specs/dual-mode-extension-loader/`, `openspec/specs/install-binary-command/`, `openspec/specs/mode-cycle-keybinding/`, `openspec/specs/rpc-ask-debug/`, `openspec/specs/session-directory-event/`, `openspec/specs/skill-rediscovery/` |
| OWP AI package | `packages/ai/src/cli.ts`, `packages/ai/src/env-api-key.ts`, `packages/ai/src/index.ts`, `packages/ai/src/utils/h2-fetch.ts`, `packages/ai/src/utils/schema/normalize-cca.ts`, `packages/ai/src/utils/schema/sanitize-google.ts`, `packages/ai/src/utils/schema/strict-mode.ts`, `packages/ai/src/utils/schema/zod-decontaminate.ts`, `packages/ai/src/utils/tool-call-healing.ts`, `packages/ai/test/kimi-tool-call-healing.test.ts` |
| OWP agent package | `packages/agent/src/append-only-context.ts`, `packages/agent/test/otel.test.ts` |
| OWP coding-agent package | `packages/coding-agent/CHANGELOG.md`, `packages/coding-agent/src/autocomplete/autocomplete.ts`, `packages/coding-agent/src/extensibility/inventory/types.ts`, `packages/coding-agent/scripts/legacy-pi-virtual-module.ts`, `packages/coding-agent/src/cli/gallery-fixtures/segments.ts`, `packages/coding-agent/src/cli/web-search-cli.ts`, `packages/coding-agent/src/commands/install.ts`, `packages/coding-agent/src/config/all-settings.ts`, `packages/coding-agent/src/config/file-lock.ts`, `packages/coding-agent/src/config/model-discovery.ts`, `packages/coding-agent/src/config/models-config-schema-bundle.ts`, `packages/coding-agent/src/config/models-config-schema.ts`, `packages/coding-agent/src/config/models-config-writer.ts`, `packages/coding-agent/src/config/provider-probe.ts`, `packages/coding-agent/src/config/registry.ts`, `packages/coding-agent/src/config/schema-introspector.ts`, `packages/coding-agent/src/discovery/omp-plugins.ts`, `packages/coding-agent/src/edit/blackbox.ts`, `packages/coding-agent/src/edit/diff.ts`, `packages/coding-agent/src/edit/modes/replace.ts`, `packages/coding-agent/src/edit/normalize.ts`, `packages/coding-agent/src/edit/notebook.ts`, `packages/coding-agent/src/edit/read-file.ts`, `packages/coding-agent/src/edit/settings.ts`, `packages/coding-agent/src/eval/llm-bridge.ts`, `packages/coding-agent/src/extensibility/extensions/types.ts`, `packages/coding-agent/src/extensibility/settings.ts`, `packages/coding-agent/src/internal-urls/docs-index.generated.ts`, `packages/coding-agent/src/internal-urls/memory-protocol.ts`, `packages/coding-agent/src/irc/settings.ts`, `packages/coding-agent/src/launch/broker.ts`, `packages/coding-agent/src/main.ts`, `packages/coding-agent/src/markit/converters/mammoth.d.ts`, `packages/coding-agent/src/mcp/discoverable-tool-metadata.ts`, `packages/coding-agent/src/modes/ask-mode/ask-mode-guard.ts`, `packages/coding-agent/src/modes/ask-mode/readonly-tools.ts`, `packages/coding-agent/src/modes/ask-mode/state.ts`, `packages/coding-agent/src/modes/components/dynamic-border.ts`, `packages/coding-agent/src/modes/components/extensions/dashboard-runtime.ts`, `packages/coding-agent/src/modes/components/schema-driven-wizard.ts`, `packages/coding-agent/src/modes/controllers/selector-controller.ts`, `packages/coding-agent/src/modes/debug-mode/log-server.ts`, `packages/coding-agent/src/modes/debug-mode/state.ts`, `packages/coding-agent/src/modes/types.ts`, `packages/coding-agent/src/plan-mode/settings.ts`, `packages/coding-agent/src/prompts/agents/oracle.md`, `packages/coding-agent/src/prompts/system/ask-mode-off.md`, `packages/coding-agent/src/prompts/system/debug-mode-off.md`, `packages/coding-agent/src/prompts/system/plan-mode-subagent.md`, `packages/coding-agent/src/prompts/tools/apply-patch.md`, `packages/coding-agent/src/prompts/tools/ask-followup-question.md`, `packages/coding-agent/src/prompts/tools/mimo.md`, `packages/coding-agent/src/prompts/tools/patch.md`, `packages/coding-agent/src/prompts/tools/replace.md`, `packages/coding-agent/src/session/settings.ts`, `packages/coding-agent/src/slash-commands/commands/add-provider.ts`, `packages/coding-agent/src/tools/ask-followup-question.ts`, `packages/coding-agent/src/tools/auto-generated-guard.ts`, `packages/coding-agent/src/tools/bash-interactive.ts`, `packages/coding-agent/src/tools/builtin-names.ts`, `packages/coding-agent/src/tools/checkpoint.ts`, `packages/coding-agent/src/tools/computer/exposure.ts`, `packages/coding-agent/src/tools/render-utils.ts`, `packages/coding-agent/src/tools/resolve.ts`, `packages/coding-agent/src/tools/tool-errors.ts`, `packages/coding-agent/src/tools/tts.ts`, `packages/coding-agent/src/tui/code-cell.ts`, `packages/coding-agent/src/tui/file-list.ts`, `packages/coding-agent/src/tui/hyperlink.ts`, `packages/coding-agent/src/tui/index.ts`, `packages/coding-agent/src/tui/output-block.ts`, `packages/coding-agent/src/tui/status-line.ts`, `packages/coding-agent/src/tui/tree-list.ts`, `packages/coding-agent/src/tui/types.ts`, `packages/coding-agent/src/tui/utils.ts`, `packages/coding-agent/src/utils/sixel.ts` |
| Tool command transport (bash commands) | `packages/coding-agent/src/tools/tool-commands.ts`, `packages/coding-agent/src/tools/streaming-output.ts`, `packages/coding-agent/src/tools/output-meta-format.ts`, `packages/coding-agent/src/tools/grouped-file-output.ts`, `packages/coding-agent/src/tools/hashline-format.ts`, `packages/coding-agent/src/exec/tool-cli.ts`, `packages/coding-agent/src/exec/tool-command-host.ts`, `packages/coding-agent/src/eval/tool-bridge-policy.ts`, `packages/coding-agent/src/utils/tool-wire-name.ts`, `packages/coding-agent/src/exec/bash-executor.ts`, `packages/coding-agent/src/tools/bash.ts`, `packages/coding-agent/src/tools/settings.ts`, `packages/coding-agent/src/prompts/system/tool-command-catalog.md`, `packages/coding-agent/src/prompts/system/tool-command-description-cut.md`, `sdk/go/omp-rpc/wire.go`, `sdk/python/omp-rpc/src/omp_rpc/_wire.py`, `sdk/rust/omp-rpc/src/wire.rs`, `packages/coding-agent/src/modes/rpc/wire/rpc-wire.generated.ts`, `packages/coding-agent/src/modes/rpc/wire/rpc-wire.schema.json`, `packages/coding-agent/src/modes/rpc/wire/state.ts` |
| OWP xd:// transport (xdev.ts) | `packages/coding-agent/src/tools/xdev.ts`, `packages/coding-agent/src/extensibility/extensions/wrapper.ts`, `packages/coding-agent/src/internal-urls/xd-protocol.ts`, `packages/coding-agent/src/tools/context.ts` |
| OWP natives package | `packages/natives/native/embedded-addon.js`, `packages/natives/native/index.d.ts`, `packages/natives/test/windows-staging.test.ts` |
| OWP stats package | `packages/stats/src/aggregator.ts`, `packages/stats/src/db.ts` |
| OWP TUI package | `packages/tui/src/symbols.ts`, `packages/tui/src/utils.ts`, `packages/tui/test/issue-848-repro.test.ts`, `packages/tui/test/keys.test.ts`, `packages/tui/test/status-line-loop.test.ts`, `packages/tui/test/status-line-model.test.ts` |
| OWP utils package |  |
| OWP catalog package | `packages/catalog/src/compat/rules.json`, `packages/catalog/src/models.json`, `packages/catalog/src/compat/rules/classes/anthropic.kdl`, `packages/catalog/test/build.test.ts`, `packages/catalog/test/generated-policies.test.ts`, `packages/catalog/test/synthetic-provider.test.ts`, `packages/catalog/test/yolo-auto-provider.test.ts` |
| OWP Rust crates | `crates/pi-natives/src/shell.rs`, `crates/pi-shell/src/lib.rs`, `crates/vendor/brush-core/src/keywords.rs`, `crates/vendor/brush-core/src/lib.rs`, `crates/vendor/brush-core/src/shell.rs` |
| Shell host-command seam (tool commands) | `crates/pi-natives/src/shell/commands.rs`, `crates/pi-shell/src/host.rs`, `crates/pi-shell/src/shell.rs`, `crates/shell/tests/shell_names.rs`, `crates/shell/tests/host_commands.rs`, `crates/vendor/brush-core/src/host_commands.rs`, `crates/vendor/brush-core/src/shell/builder.rs`, `crates/vendor/brush-core/src/shell/builtin_registry.rs` |
| OWP scripts | `scripts/eval-bench-runs.ts`, `scripts/session-stats/README.md` |
| OWP Python RPC | `python/robomp/LICENSE`, `python/robomp/docs/pr-review-handoff.md`, `python/robomp/src/issue_index.py`, `python/robomp/src/prompts/followup_release.md`, `python/robomp/src/prompts/kickoff_pr_review.md`, `python/robomp/src/prompts/kickoff_release.md`, `python/robomp/src/prompts/review_completion_reminder.md`, `python/robomp/src/prompts/system_append_pr_review.md`, `python/robomp/src/prompts/system_append_release.md`, `python/robomp/src/static/assets/index-BCntletT.js`, `python/robomp/src/static/assets/style-B9LxyhOi.css`, `python/robomp/src/static/index.html`, `python/robomp/tests/test_git_ops.py`, `python/robomp/tests/test_issue_index.py`, `python/robomp/tests/test_queue_dispatch.py`, `python/robomp/tests/test_retry.py`, `python/robomp/tests/test_status_contract.py`, `python/robomp/tests/test_tasks.py`, `python/robomp/tests/test_tasks_release.py`, `python/robomp/web/index.html`, `python/robomp/web/package.json`, `python/robomp/web/scripts/verify-cards.ts`, `python/robomp/web/scripts/verify-live.ts`, `python/robomp/web/src/App.tsx`, `python/robomp/web/src/api.ts`, `python/robomp/web/src/components/Browse.tsx`, `python/robomp/web/src/components/Events.tsx`, `python/robomp/web/src/components/GlassCard.tsx`, `python/robomp/web/src/components/IssueCard.tsx`, `python/robomp/web/src/components/IssueLink.tsx`, `python/robomp/web/src/components/LifecycleStepper.tsx`, `python/robomp/web/src/components/Logs.tsx`, `python/robomp/web/src/components/Pill.tsx`, `python/robomp/web/src/components/Pipeline.tsx`, `python/robomp/web/src/components/Releases.tsx`, `python/robomp/web/src/components/ThemeToggle.tsx`, `python/robomp/web/src/components/Trigger.tsx`, `python/robomp/web/src/components/shell/Rail.tsx`, `python/robomp/web/src/components/shell/Shell.tsx`, `python/robomp/web/src/components/shell/TopBar.tsx`, `python/robomp/web/src/components/shell/Vitals.tsx`, `python/robomp/web/src/components/views/Activity.tsx`, `python/robomp/web/src/components/views/Operations.tsx`, `python/robomp/web/src/components/views/Triage.tsx`, `python/robomp/web/src/config.ts`, `python/robomp/web/src/env.d.ts`, `python/robomp/web/src/format.ts`, `python/robomp/web/src/main.tsx`, `python/robomp/web/src/state.ts`, `python/robomp/web/src/styles/index.css`, `python/robomp/web/src/theme.ts`, `python/robomp/web/src/types.ts`, `python/robomp/web/src/view.ts`, `python/robomp/web/src/work-items.contract.test.ts`, `python/robomp/web/src/work-items.test.ts`, `python/robomp/web/src/work-items.ts`, `python/robomp/web/test/fixtures/status-contract.json`, `python/robomp/web/tsconfig.json`, `python/robomp/web/vite.config.ts` |
| OWP documentation | `docs/ask_session.md`, `docs/bugs/ask-mode-switch-tool-missing.md`, `docs/bugs/bytecode-childprocess-binding.md`, `docs/bugs/debug-mode-lifecycle.md`, `docs/bugs/edit-tool-session-gaps.md`, `docs/bugs/explore-subagent-connection-error.md`, `docs/bugs/plan-mode-resolve-bug.md`, `docs/debug_session.md`, `docs/maintaining-owp-fork.md`, `docs/mode-registry-future-architecture.md`, `docs/notebook-tool-runtime.md`, `docs/web-native-feasibility.md` |
| OWP GitHub config |  |
| OWP root config and assets | `.dockerignore`, `.fallowrc.jsonc`, `.gitattributes`, `AGENTS.md`, `Cargo.toml`, `Dockerfile`, `LICENSE`, `bunfig.toml`, `package.json`, `packages/tsconfig.workspace.json`, `rust-analyzer.toml`, `rust-toolchain.toml`, `rustfmt.toml`, `tsconfig.base.json`, `tsconfig.json`, `tsconfig.tools.json` |
| Command dispatch composition | `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/src/slash-commands/builtin-modes.ts`, `packages/coding-agent/src/slash-commands/builtin-registry.ts` |
| Forklift harness | `.forklift/`, `.omp/skills/forklift-doctor/`, `.omp/skills/forklift-init/`, `.omp/skills/forklift-maintain/`, `.omp/skills/sync-upstream/`, `.omp/commands/forklift-bootstrap.md`, `.omp/commands/forklift-feature.md`, `.omp/commands/forklift-sync.md`, `.omp/commands/forklift-audit.md`, `.omp/commands/forklift-rebuild.md`, `.omp/commands/forklift.md`, `AGENT.md` |
| OWP fork test suite | `packages/coding-agent/test/agent-session-message-pipeline.test.ts`, `packages/coding-agent/test/agent-session-plan-mode-convergence.test.ts`, `packages/coding-agent/test/config/schema-introspector.test.ts`, `packages/coding-agent/test/discovery/agent-fields.test.ts`, `packages/coding-agent/test/discovery/agents-monorepo-skills.test.ts`, `packages/coding-agent/test/discovery/pi-provider.test.ts`, `packages/coding-agent/test/edit-blackbox.test.ts`, `packages/coding-agent/test/edit-mode.test.ts`, `packages/coding-agent/test/edit-tool-details.test.ts`, `packages/coding-agent/test/extensions/skill-grouping.test.ts`, `packages/coding-agent/test/file-lock.test.ts`, `packages/coding-agent/test/interactive-mode-plan-review.test.ts`, `packages/coding-agent/test/interactive-mode-status.test.ts`, `packages/coding-agent/test/modes/ask-mode/ask-mode-context-injection.test.ts`, `packages/coding-agent/test/modes/ask-mode/ask-mode-enforcement.test.ts`, `packages/coding-agent/test/modes/ask-mode/ask-mode-guard.test.ts`, `packages/coding-agent/test/modes/ask-mode/bash-readonly.test.ts`, `packages/coding-agent/test/modes/ask-mode/tool-guard.test.ts`, `packages/coding-agent/test/modes/debug-mode/debug-log-server.test.ts`, `packages/coding-agent/test/modes/debug-mode/debug-mode-context-injection.test.ts`, `packages/coding-agent/test/modes/extensions/extension-state-manager.test.ts`, `packages/coding-agent/test/modes/interactive-mode/handle-switch-mode.test.ts`, `packages/coding-agent/test/modes/mode-segment-status.test.ts`, `packages/coding-agent/test/plan-mode/approved-plan.test.ts`, `packages/coding-agent/test/plan-mode/plan-mode-resolve.test.ts`, `packages/coding-agent/test/plan-mode/plan-run.test.ts`, `packages/coding-agent/test/plan-mode/storage.test.ts`, `packages/coding-agent/test/sdk-session-directory-event.test.ts`, `packages/coding-agent/test/session/skill-rediscovery-new-session.test.ts`, `packages/coding-agent/test/settings-manager.test.ts`, `packages/coding-agent/test/settings-provenance.test.ts`, `packages/coding-agent/test/slash-commands/debug.test.ts`, `packages/coding-agent/test/slash-commands/plan-subcommands.test.ts`, `packages/coding-agent/test/status-line-overflow.test.ts`, `packages/coding-agent/test/status-line-time-spent.test.ts`, `packages/coding-agent/test/tools/index.test.ts`, `packages/coding-agent/test/tools/provider-schema-compatibility.test.ts`, `packages/coding-agent/test/tools/schema-validation.test.ts`, `packages/coding-agent/test/tools/switch-mode.test.ts`, `packages/coding-agent/test/tools/web-search-exa.test.ts`, `packages/coding-agent/test/tools/web-search-google-ai.test.ts`, `packages/coding-agent/test/tools/web-search-serpapi.test.ts`, `packages/coding-agent/test/vibe/vibe-runtime.test.ts`, `packages/coding-agent/test/web/search/fork-engines.test.ts` |
| OWP robomp web bundle | `python/robomp/src/static/assets/index-BCntletT.js`, `python/robomp/src/static/assets/style-B9LxyhOi.css`, `python/robomp/src/static/index.html` |

> **Note:** The § Owned Symbols table below is generally more current than this § Feature Stack, because new shared-file symbols are registered immediately while high-level feature rows may lag. After any feature merge, audit both tables.
## Feature Semantics

What each feature changes, why, and what a rebase must preserve.

### Settings layering (project/global scope + revert)
Per-setting provenance (getLayer), scoped set({scope: project|global}) persisting to <project>/.omp/config.yml, clearGlobal/clearProject revert; settings UI layer badges + Ctrl+S scope toggle + Delete revert
- **Upstream behavior:** Upstream writes settings to one layer with no getLayer provenance, project scope or layer-specific revert.
- **Invariants:**
  - getLayer precedence is override > project > global > default
  - project-scoped set persists to <project>/.omp/config.yml and fires change notifications
  - settings UI badges, Ctrl+S scope toggle and Delete revert remain wired to getLayer/set/clear
  - env-supplied values are never prefilled or persisted
- **Entry points:**
  - `packages/coding-agent/src/config/settings.ts:Settings.set`
  - `packages/coding-agent/src/config/settings.ts:Settings.getLayer`
  - `packages/coding-agent/src/config/settings.ts:Settings.clearProject`
  - `packages/coding-agent/src/config/settings-ui.ts:createSettingsHost`
  - `packages/tui/src/overlays/settings-selector.ts:SettingsSelectorComponent`
- **Test command:** `bun test test/settings-provenance.test.ts test/settings-manager.test.ts`

## Intent
Let users see which config layer supplies a setting and write/revert it in project or user-global scope without touching env-supplied values.
## Upstream behavior changed
Upstream has one writable config layer; the fork adds provenance, scoped writes, override/project/global/default precedence and explicit reverts.
## Invariants
- getLayer precedence stays override > project > global > default.
- Project writes persist to <project>/.omp/config.yml and notify listeners; global writes go through the registry plumbing.
- UI layer badges, Ctrl+S scope toggle and Delete revert keep calling host getLayer/set/clear.
## Entry points
- packages/coding-agent/src/config/settings.ts:Settings.set
- packages/coding-agent/src/config/settings.ts:Settings.getLayer
- packages/coding-agent/src/config/settings-ui.ts:createSettingsHost
- packages/tui/src/overlays/settings-selector.ts:SettingsSelectorComponent
## Conflict notes
Keep the fork's layered settings and pre-rebuild TUI selector; upstream's single-layer manager and TUI deletions lose provenance, scope and revert.

### Identity
README fork marker
- **Upstream behavior:** Upstream's README presents omp by Stencil Labs and has no oh-wiblo-pi identity or personal-overlay section.
- **Invariants:**
  - README retains the oh-wiblo-pi name, personal-fork credit and additive-overlay description
  - sync never overwrites the fork identity section with upstream's omp tagline
- **Entry points:**
  - `README.md:oh-wiblo-pi`

## Intent
Mark this repository as oh-wiblo-pi, a personal overlay on oh-my-pi, so users and agents can tell it apart from upstream.
## Upstream behavior changed
Upstream README brands omp from Stencil Labs with the "A coding agent with the IDE wired in" tagline; the fork replaces it with a personal-fork section.
## Invariants
- README keeps the oh-wiblo-pi name/tagline, the personal-fork credit line and the additive-overlay explanation.
- The curated-skills, opinionated-defaults and extended-config-discovery description remains, along with the pi-mono -> oh-my-pi -> oh-wiblo-pi lineage.
## Entry points
- README.md:oh-wiblo-pi
## Conflict notes
Keep the fork identity marker; take upstream documentation additions elsewhere but never restore the omp-only tagline or drop the personal-fork credits.

### Ask mode
- **Upstream behavior:** Upstream ships no read-only Ask mode, /ask command or ask-mode tool guard.
- **Invariants:**
  - /ask toggles ask mode and /agent exits it; non-readonly tools and mutating bash calls are blocked with a switch_mode("agent") hint.
  - The ask-mode system-prompt context is injected only while the mode is enabled and is not repeated from prior turns.
- **Entry points:**
  - `packages/coding-agent/src/modes/ask-mode/ask-mode-guard.ts:enforceAskModeGuard`
  - `packages/coding-agent/src/modes/ask-mode/tool-guard.ts:wrapToolWithAskModeGuard`
  - `packages/coding-agent/src/session/agent-session.ts:getModeContextPrompt`
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY`
- **Test command:** `bun test packages/coding-agent/test/modes/ask-mode/`

## Intent
Add a read-only conversation mode for codebase Q&A; mutating tools stay blocked until the user approves a switch to agent mode.
## Upstream behavior changed
Upstream has no ask mode, /ask command or read-only tool guard; the fork adds mode state, prompt injection and guarded tool execution.
## Invariants
- /ask toggles ask mode and /agent exits it; the guard reads live mode state on every tool call.
- ask-mode-context.md is injected only while ask mode is enabled and is not echoed back from history.
## Entry points
- packages/coding-agent/src/modes/ask-mode/ask-mode-guard.ts:enforceAskModeGuard
- packages/coding-agent/src/modes/ask-mode/tool-guard.ts:wrapToolWithAskModeGuard
- packages/coding-agent/src/session/agent-session.ts:getAskModeState
- packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY
## Conflict notes
Keep the fork blocks in agent-session.ts and builtin-registry.ts (ask state, context prompt, /ask); take upstream changes elsewhere and never drop the guard modules.

### switch_mode tool
Agent-initiated mode switch; always active at top level, never xd://-mounted
- **Upstream behavior:** Upstream has no agent-callable switch_mode tool; mode changes are operator-driven, so the model-visible outcome text and system-prompt mode line are fork-only.
- **Invariants:**
  - switch_mode is always active at top level and never mounted as an xd:// tool command.
  - The current mode is derived from live flags, never from a cached activeMode field.
  - No-op requests skip confirmation; paused plan/goal requests resume rather than short-circuit; declined and unavailable switches report the ending mode.
  - The tool result text and system-prompt mode line state the harness mode the model can rely on.
- **Entry points:**
  - `packages/coding-agent/src/tools/switch-mode.ts:SwitchModeTool`
  - `packages/coding-agent/src/tools/index.ts:HIDDEN_TOOLS`
  - `packages/coding-agent/src/modes/mode-state.ts:deriveModeSnapshot`
  - `packages/coding-agent/src/modes/interactive-mode.ts:handleSwitchModeTool`
- **Test command:** `bun test test/tools/switch-mode.test.ts`

## Intent
Let the model request a mode transition itself instead of relying on operator keybindings; generalize the old exit_plan_mode path into a top-level hidden tool that reports the true outcome back to the model.
## Upstream behavior changed
Upstream has no agent-callable switch_mode tool; mode changes are operator-driven, so the result text and system-prompt mode line are fork-only.
## Invariants
- switch_mode stays a hidden top-level tool, never xd://-mounted, with mode names agent/ask/plan/debug/goal.
- Mode is derived from live flags; no cached activeMode may reappear or desync the tool and keyboard cycle.
- A no-op request skips confirmation, a paused plan/goal is not a no-op, and declined or unavailable switches report the real ending mode.
## Entry points
- packages/coding-agent/src/tools/switch-mode.ts:SwitchModeTool
- packages/coding-agent/src/tools/index.ts:HIDDEN_TOOLS
- packages/coding-agent/src/modes/mode-state.ts:deriveModeSnapshot
- packages/coding-agent/src/modes/interactive-mode.ts:handleSwitchModeTool
## Conflict notes
Keep the fork side on tool registration and mode-state hunks; upstream has no equivalent tool. Merge unrelated tool plumbing but reapply the switch_mode factory and derived-snapshot contract.

### Debug mode
Mode directive is appended by AgentSession.getModeContextPrompt(); the log server is started in enableDebugMode and stopped on disable/dispose
- **Upstream behavior:** Upstream has no debug harness mode and binds `/debug` to its debugger-tool selector; the fork reserves the bare command for a mode toggle and keeps the selector at `/debug tools`.
- **Invariants:**
  - Debug mode starts a loopback-only log server (port 0) whose POST /ingest/<sessionId> appends NDJSON to .pi/debug-<sessionId>.log, and stops it on disable or dispose.
  - The mode directive is rendered with live ingestUrl/logPath/sessionId, appended last, and ask mode still takes precedence.
  - A disable racing server bind stops the late handle; the model must not fix without runtime log evidence or remove instrumentation before verified success.
- **Entry points:**
  - `packages/coding-agent/src/modes/debug-mode/log-server.ts:startLogServer`
  - `packages/coding-agent/src/modes/debug-mode/state.ts:DebugModeState`
  - `packages/coding-agent/src/session/agent-session.ts:enableDebugMode`
  - `packages/coding-agent/src/session/agent-session.ts:getModeContextPrompt`
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY`
  - `packages/coding-agent/src/prompts/system/debug-mode-context.md:debug_mode_logging`
- **Test command:** `bun test test/modes/debug-mode/debug-log-server.test.ts test/modes/debug-mode/debug-mode-context-injection.test.ts test/slash-commands/debug.test.ts`

## Intent
Add a model-visible debug harness mode that forbids code-only fixes and requires runtime evidence from a local NDJSON log endpoint.
## Upstream behavior changed
Upstream has no debug harness mode and its `/debug` name selects the debugger-tool UI; the fork reserves `/debug` for the toggle and keeps the selector at `/debug tools`.
## Invariants
- Enabling starts a loopback-only Bun.serve on port 0; POST /ingest/<sessionId> appends NDJSON to .pi/debug-<sessionId>.log; disabling or dispose stops the server.
- getModeContextPrompt renders debug-mode-context.md with ingestUrl/logPath/sessionId and is appended last so ask mode still wins and cached prompt prefixes stay stable.
- A bind race with disable stops the late server; instrumentation must remain until log-proven verification and user confirmation.
## Entry points
- packages/coding-agent/src/modes/debug-mode/log-server.ts:startLogServer
- packages/coding-agent/src/session/agent-session.ts:enableDebugMode
- packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY
- packages/coding-agent/src/prompts/system/debug-mode-context.md:debug_mode_logging
## Conflict notes
Keep the fork toggle and the lifecycle-array name filter against upstream's `/debug` selector; port unrelated slash-command plumbing but never let the upstream selector reclaim the bare name.

### Local discovery + two-level scan
Providers self-register on import; discovery/index.ts is the only trigger and MUST keep importing ./pi
- **Upstream behavior:** Upstream discovers none of the local `.pi` layout and has no import-time self-registering `pi` provider.
- **Invariants:**
  - discovery/index.ts keeps the `./pi` import; all nine pi capabilities self-register on import.
  - Skills are scanned at both user (`~/.pi/agent/skills`) and project (`.pi/skills`, ancestors up to repo root) levels with author/repo/tags/group metadata.
- **Entry points:**
  - `packages/coding-agent/src/discovery/index.ts:import "./pi"`
  - `packages/coding-agent/src/discovery/pi.ts:loadSkills`
  - `packages/coding-agent/src/discovery/helpers.ts:scanSkillsFromDir`
- **Test command:** `bun test packages/coding-agent/test/discovery/pi-provider.test.ts`

## Intent
Self-register the local `.pi` provider on import so user and project config, skills, slash commands, MCP, settings and other capabilities are discovered without a central loader.
## Upstream behavior changed
Upstream has no `.pi` provider and no self-registration trigger; the fork adds `pi.ts` (nine capabilities) plus the `./pi` import in `discovery/index.ts`, and skill metadata/group parsing in `helpers.ts`.
## Invariants
- `discovery/index.ts` keeps `import "./pi"` — dropping it silently disables the whole provider.
- `pi.ts` keeps all nine `registerProvider` calls with `PROVIDER_ID = "pi"` at priority 90.
- Two-level scan stays: user `~/.pi/agent/…` and project `.pi/…` (project walks ancestors up to the repo root); `author`/`repo`/`tags` come from frontmatter or `metadata`, `group` from the skill directory name.
## Entry points
- packages/coding-agent/src/discovery/index.ts:import "./pi"
- packages/coding-agent/src/discovery/pi.ts:loadSkills
- packages/coding-agent/src/discovery/helpers.ts:scanSkillsFromDir
## Conflict notes
Keep the fork import and `pi.ts` self-registration on the upstream discovery side; take upstream additions to other providers but never resolve a conflict by dropping `./pi`.

### Skill grouping
- **Upstream behavior:** Upstream has flat per-extension toggles with no skill grouping metadata and no longer ships these pre-rebuild TUI files.
- **Invariants:**
  - Skill frontmatter author/repo/tags are parsed and group falls back to the skill directory.
  - Bulk group toggles persist synthetic `skill-<axis>:<value>` keys and member ids in `disabledExtensions`, resolved by isSkillDisabledByGroup.
  - Re-enabling an individual skill clears every synthetic group key applying to it.
  - Grouping axis cycles dir -> tag -> repo -> author; unmatched skills remain flat.
- **Entry points:**
  - `packages/coding-agent/src/modes/components/extensions/state-manager.ts:createExtensionSettingsAdapter`
  - `packages/coding-agent/src/modes/components/extensions/state-manager.ts:toggleGroup`
  - `packages/tui/src/overlays/extensions/extension-dashboard.ts:toggleSkillGroup`
  - `packages/tui/src/overlays/extensions/extension-list.ts:cycleGroupingAxis`
- **Test command:** `bun test packages/coding-agent/test/extensions/skill-grouping.test.ts`

## Intent
Group skills in the extension dashboard so users can discover and bulk-toggle them by author, repo, tag, or directory instead of per-skill ids.
## Upstream behavior changed
Upstream offers flat per-extension toggles with no skill metadata axes and rebuilt the TUI; the fork keeps the pre-rebuild dashboard with grouping on top.
## Invariants
- Skill carries author/repo/tags/group (group falls back to directory) parsed from frontmatter.
- Group-header toggles write synthetic `skill-<axis>:<value>` keys plus every member id into `disabledExtensions`; `isSkillDisabledByGroup` resolves them and re-enabling one skill clears its synthetic keys.
- Axis cycles dir -> tag -> repo -> author; skills lacking metadata on the active axis stay flat rather than getting dummy headers.
## Entry points
- packages/coding-agent/src/capability/skill.ts:Skill
- packages/coding-agent/src/modes/components/extensions/state-manager.ts:isSkillDisabledByGroup
- packages/tui/src/overlays/extensions/extension-dashboard.ts:toggleSkillGroup
- packages/tui/src/overlays/extensions/extension-list.ts:cycleGroupingAxis
## Conflict notes
Keep the fork's group-aware resolution and pre-rebuild TUI files when upstream's flat toggles or TUI rebuild conflict; port upstream disabled-extension changes into these seams.

### ACP: session role model cycle
Exposes the session's configured role-model cycle (the TUI slider's counterpart) as an ACP select config option, and carries the user's plan-refinement feedback back through the elicitation reply so the plan can be updated instead of only approved
- **Upstream behavior:** Upstream ACP has no role config option and asks approval with a two-value select over a 12-line preview, without user feedback.
- **Invariants:**
  - Hide the role select when no cycle is configured; reject unknown role values.
  - Apply role changes to the session only, never to persisted settings.
  - Approve only on the explicit approve value; dismissal, cancel and timeout must not approve.
  - Carry elicitation feedback into the refinement text returned to the agent.
- **Entry points:**
  - `packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.setSessionConfigOption`
  - `packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.#buildConfigOptions`
  - `packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.#requestAcpPlanApprovalChoice`
  - `packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.#handleAcpPlanProposal`
- **Test command:** `bun test packages/coding-agent/test/acp-agent.test.ts packages/coding-agent/test/acp-event-mapper.test.ts packages/coding-agent/test/acp-lazy-startup.test.ts`

## Intent
Give ACP clients the TUI slider's role-tier switch and return the user's plan-refinement text to the agent instead of a bare refine signal.
## Upstream behavior changed
Upstream publishes no role config option and uses a two-value approve/refine select over a 12-line plan preview; it carries no feedback back to the agent.
## Invariants
- The `role` option is hidden when no role cycle is configured; an unknown role write still throws.
- A role write is session-scoped via `applyRoleModel()` and never persisted to settings.
- Only the explicit `Approve plan` value approves; cancel, dismissal and timeout keep plan mode active.
- Refinement feedback is echoed into the agent tool result; empty feedback keeps the original guidance.
## Entry points
- packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.setSessionConfigOption
- packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.#buildConfigOptions
- packages/coding-agent/src/modes/acp/acp-agent.ts:AcpAgent.#requestAcpPlanApprovalChoice
## Conflict notes
Keep the fork's role option, feedback form and 32 KiB bounded plan body; upstream's simpler boolean elicitation on the same hunks must not win.

### baseUrl resolution
- **Upstream behavior:** Upstream has no ModelsConfigFile re-export from model-registry; it imports the config file directly from config/models-config.
- **Invariants:**
  - model-registry.ts keeps exporting ModelsConfigFile.
  - resolveProviderBaseUrl remains the single baseUrl decision point with baseUrlApis scoping and pi-native precedence.
  - Configured models.yml baseUrl normalization and descriptor baseUrl precedence survive rebase.
- **Entry points:**
  - `packages/coding-agent/src/config/model-registry.ts:ModelsConfigFile`
  - `packages/coding-agent/src/config/model-patch.ts:resolveProviderBaseUrl`

## Intent
Keep `ModelsConfigFile` re-exported from the model-registry module: that module is the fork's public seam for model configuration while baseUrl decisions stay with the shared resolver.
## Upstream behavior changed
Upstream imports `ModelsConfigFile` only from `config/models-config` and does not re-export it through `config/model-registry`; the fork adds that single re-export.
## Invariants
- `packages/coding-agent/src/config/model-registry.ts` continues to export `ModelsConfigFile` so registry consumers keep compiling.
- `resolveProviderBaseUrl` stays the single decision point for provider baseUrl application, honoring `baseUrlApis` scoping and provider-wide `transport: "pi-native"`.
- The registry's configured baseUrl path (`normalizeLiteLLMDiscoveryBaseUrl` / `normalizeBareDiscoveryBaseUrl`) and `#descriptorBaseUrl` precedence stay intact.
## Entry points
- packages/coding-agent/src/config/model-registry.ts:ModelsConfigFile
- packages/coding-agent/src/config/model-patch.ts:resolveProviderBaseUrl
## Conflict notes
Keep the fork's re-export in import/export hunks; take upstream changes to the baseUrl resolver itself unless they remove the scoping or pi-native precedence above.

### enabledModels glob matches slash-bearing model ids
matchingGlobModels flattens the model-id separator before applying a Bun.Glob star, so enabledModels globs such as zro/* match slash-bearing ids (zro/zai-org/glm-5.3-flash). Required by the Zro gateway integration: upstream's single-segment star matched nothing, and the resulting empty scope failed startup with a misleading 'no usable credentials' error.
- **Upstream behavior:** Upstream's single-segment Bun.Glob star cannot match slash-bearing model ids, so provider/* enabledModels globs select nothing.
- **Invariants:**
  - matchingGlobModels flattens id slashes to '-' before matching provider/id and bare id with a lowercased Bun.Glob.
  - Provider-scoped star globs never match models from another provider.
- **Entry points:**
  - `packages/coding-agent/src/config/model-resolver.ts:matchingGlobModels`
  - `packages/coding-agent/src/config/model-resolver.ts:filterAvailableModelsByEnabledPatterns`
- **Test command:** `bun test packages/coding-agent/test/model-resolver.test.ts`

## Intent
Zro-style gateways serve slash-bearing upstream ids (`zai-org/glm-5.3-flash`) behind a provider (`zro`); `enabledModels: ["zro/*"]` must keep them in scope so startup does not fail with a misleading "no usable credentials" error.
## Upstream behavior changed
Upstream matched `provider/modelId` with a single-segment `Bun.Glob` star, so `zro/*` matched nothing for slash-bearing ids.
## Invariants
- `matchingGlobModels` lowercases, flattens `/` in the model id to `-`, and matches `${provider}/${flattenedId}` plus the bare flattened id.
- Star globs never bleed across providers (`deepseek-*` matches only the `aiand` slash-id provider).
- Both `filterAvailableModelsByEnabledPatterns` and `resolveAllowedModels` see the widened scope.
## Entry points
- packages/coding-agent/src/config/model-resolver.ts:matchingGlobModels
- packages/coding-agent/src/config/model-resolver.ts:filterAvailableModelsByEnabledPatterns
## Conflict notes
Keep the fork's flattened-id glob match over upstream's raw `provider/id` match; the regression test locks the Zro case.

### Zro gateway launch via the omp binary name
zro (github.com/moonmath-ai/zro) spawns whatever `omp` resolves to on PATH, so the fork is launched through the compiled `dist/omp` entry the build already emits. Setup is documented in docs/zro-launcher.md; the fork ships no launcher script.
- **Upstream behavior:** Upstream ships no Zro launch path; its `omp` binary on PATH is what Zro would spawn without this fork's build and docs.
- **Invariants:**
  - no launcher script is added; `dist/omp` stays byte-identical to `dist/owp`
  - Zro-written config.yml, zro.yml, models.yml and mcp.json remain consumable by OWP
  - slash-bearing enabledModels globs keep matching so startup does not fail with the misleading credentials error
- **Entry points:**
  - `docs/zro-launcher.md:No separate binary, no launcher script`
  - `packages/coding-agent/scripts/build-binary.ts:ompPath`
  - `packages/coding-agent/src/config/model-resolver.ts:matchingGlobModels`

## Intent
Document launching this fork through Zro, which spawns the `omp` name from PATH; that name must be the build's byte-identical `dist/omp`, with no launcher script.
## Upstream behavior changed
Upstream has no Zro launch documentation or PATH guidance, so an unmodified `omp` on PATH launches upstream instead of the fork.
## Invariants
- The build keeps emitting `dist/omp` alongside `dist/owp`; the fork ships no wrapper or launcher script.
- Zro's isolated config.yml, zro.yml, models.yml and mcp.json are read through OWP's existing config knobs.
- `enabledModels: ["zro/*"]` still needs the slash-bearing glob fix so gateway ids such as `zro/zai-org/glm-5.3-flash` resolve.
- PATH setup must replace the mise shim that actually wins PATH, not only `~/.local/bin/omp`.
## Entry points
- docs/zro-launcher.md:No separate binary, no launcher script
- packages/coding-agent/scripts/build-binary.ts:ompPath
- packages/coding-agent/src/config/model-resolver.ts:matchingGlobModels
## Conflict notes
Keep the fork doc, dual-name build output and glob fix; take upstream code changes that do not remove those seams.

### openai-compatible discovery
- **Upstream behavior:** Upstream owns the LiteLLM/openai-models-list discovery pipeline; the fork keeps only the registry re-export and composition seam that upstream does not carry.
- **Invariants:**
  - ModelRegistry re-exports ModelsConfigFile for catalog discovery composition
  - proxy-style configured providers stay discoverable with openai-completions as the fallback api
  - LiteLLM discovery baseUrls stay normalized and their cache namespace stays versioned
- **Entry points:**
  - `packages/coding-agent/src/config/model-registry.ts:ModelsConfigFile`
  - `packages/coding-agent/src/config/model-registry.ts:normalizeLiteLLMDiscoveryBaseUrl`

## Intent
Keep user-configured OpenAI-compatible endpoints (LiteLLM/proxy gateways) discoverable through the registry so custom gateways supply their own model lists.
## Upstream behavior changed
The fork originally added LiteLLM-backed openai-compatible discovery (f18843345d); upstream now owns the discovery pipeline, and the surviving fork-specific wiring is the ModelsConfigFile re-export used by catalog discovery composition.
## Invariants
- packages/coding-agent/src/config/model-registry.ts still re-exports ModelsConfigFile from models-config so catalog discovery composition can reach it.
- Configured providers with an `api` or `discovery.type === "proxy"` keep registering as discoverable, with `openai-completions` as the fallback api.
- LiteLLM discovery baseUrls go through normalizeLiteLLMDiscoveryBaseUrl and cached litellm rows keep the versioned `litellm-rich-v5` namespace.
## Entry points
- packages/coding-agent/src/config/model-registry.ts:ModelsConfigFile
- packages/coding-agent/src/config/model-registry.ts:normalizeLiteLLMDiscoveryBaseUrl
## Conflict notes
Keep the re-export and configured-provider discovery path; accept upstream discovery and cache-version improvements that do not remove those seams.

### disableStrictTools escape hatch
- **Upstream behavior:** Upstream already forwards the provider disableStrictTools compat flag and handles strict-tool rejections; the fork only keeps its pre-rebuild wiring.
- **Invariants:**
  - A provider-level disableStrictTools value must reach overrides, discoverable providers and built custom models as compat.disableStrictTools.
  - Anthropic requests honoring the flag omit strict tool schemas and the structured-outputs beta, including after a grammar-error retry.
- **Entry points:**
  - `packages/coding-agent/src/config/model-registry.ts:#loadCustomModels`
  - `packages/ai/src/providers/anthropic.ts:hasStrictAnthropicTools`
  - `packages/ai/src/providers/anthropic.ts:dropAnthropicStrictTools`

## Intent
Let models.yml opt a provider out of Anthropic strict-tool schemas when an endpoint rejects them, while keeping the fork's pre-rebuild shared AI files working.
## Upstream behavior changed
Upstream carries the flag and its Anthropic grammar-retry fallback itself; the fork's delta is forwarding it through the older shared-file layout.
## Invariants
- providerConfig.disableStrictTools forces { disableStrictTools: true } into provider overrides, discovery and custom-model compat.
- Anthropic transport drops strict flags and the structured-outputs beta when the flag is set or a grammar rejection forces a retry.
## Entry points
- packages/coding-agent/src/config/model-registry.ts:#loadCustomModels
- packages/ai/src/providers/anthropic.ts:hasStrictAnthropicTools
- packages/ai/src/providers/anthropic.ts:dropAnthropicStrictTools
## Conflict notes
Keep the fork's flag forwarding in model-registry.ts and the Anthropic flag branches; port upstream's surrounding changes, do not restore the old files wholesale.

### Google search provider
- **Upstream behavior:** Upstream has one keyless Google scraper provider but no Google AI Mode engine and no CAPTCHA settings, and it replaced settings-schema.ts with a centralized settings registry.
- **Invariants:**
  - GoogleProvider id "google" is always available and needs no credential; GoogleAIProvider id "google-ai" is loaded lazily through OWP_PROVIDER_LOADERS.
  - The web-search order, CAPTCHA behavior and CAPTCHA timeout settings remain wired into the settings schema.
  - Traffic or JavaScript challenges surface as SearchProviderError so the provider chain can fall back instead of hanging.
- **Entry points:**
  - `packages/coding-agent/src/web/search/providers/google.ts:GoogleProvider`
  - `packages/coding-agent/src/web/search/providers/google-ai.ts:GoogleAIProvider`
  - `packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS`
  - `packages/coding-agent/src/config/settings-schema.ts:SETTINGS_SCHEMA`

## Intent
Add keyless Google scraping plus a Google AI Mode engine with bundled-Chromium CAPTCHA handling so web search works without API credentials.
## Upstream behavior changed
Upstream ships only a single Google scraper provider, no google-ai engine or CAPTCHA settings, and replaced the fork settings-schema.ts with a centralized settings registry.
## Invariants
- GoogleProvider id google stays always available and keyless; GoogleAIProvider id google-ai stays lazily loaded through OWP_PROVIDER_LOADERS.
- Captcha behavior/timeout and web-search order settings stay selectable from the settings panel.
- A blocked search raises SearchProviderError with a fallback-friendly status instead of hanging.
## Entry points
- packages/coding-agent/src/web/search/providers/google.ts:GoogleProvider
- packages/coding-agent/src/web/search/providers/google-ai.ts:GoogleAIProvider
- packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS
- packages/coding-agent/src/config/settings-schema.ts:SETTINGS_SCHEMA
## Conflict notes
Keep both provider files and the settings entries; port google-search settings into config/all-settings.ts + config/registry.ts rather than restoring the upstream-deleted settings-schema.ts.

### SerpAPI search provider
Scraper-backed provider; its credential key (LEGACY_ENV_KEYS) lives in the AI package, so a conflict there silently kills availability
- **Upstream behavior:** Upstream ships no serpapi engine, no SERPAPI_API_KEY fallback and no SerpAPI label; only the catalog web/* engines are available.
- **Invariants:**
  - The id `serpapi` remains registered and lazily loaded with label `SerpAPI` in both the coding-agent and TUI label maps and in the provider-choice order.
  - Availability resolves from an authStorage key or SERPAPI_API_KEY through the AI package legacy env map; absence yields a clear missing-key error instead of a silent skip.
  - The URL builder keeps engine=google, num precedence and tbs override rules, and response/HTTP failures surface as SearchProviderError.
- **Entry points:**
  - `packages/coding-agent/src/web/search/providers/serpapi.ts:SerpApiProvider`
  - `packages/coding-agent/src/web/search/providers/serpapi.ts:buildSerpApiUrl`
  - `packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS`
  - `packages/coding-agent/src/web/search/types.ts:OWP_SEARCH_PROVIDER_LABELS`
  - `packages/ai/src/env-api-key.ts:LEGACY_ENV_KEYS`
  - `packages/ai/src/stream.ts:getEnvApiKey`
- **Test command:** `bun test test/tools/web-search-serpapi.test.ts`

## Intent
Add a credential-backed SerpAPI scraper engine so fork users can run web search without the catalog-only grounding providers.
## Upstream behavior changed
Upstream ships no `serpapi` engine or `SERPAPI_API_KEY` fallback and has only the catalog `web/*` provider set.
## Invariants
- `serpapi` stays in OWP_PROVIDER_LOADERS, SEARCH_PROVIDER_LABELS/ORDER/CHOICES and the TUI label map with id `serpapi` and label `SerpAPI`; credential is a stored key or SERPAPI_API_KEY via the AI package's LEGACY_ENV_KEYS.
- buildSerpApiUrl sets engine=google, q, api_key and num (numSearchResults > limit > 10), maps recency to tbs and lets googleSearch.tbs override it; answer_box and organic_results become SearchSources with requestId from json_endpoint.
- Missing credentials produce the clear SerpAPI message and HTTP/API errors become SearchProviderError so the fallback chain can continue.
## Entry points
- packages/coding-agent/src/web/search/providers/serpapi.ts:SerpApiProvider
- packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS
- packages/coding-agent/src/web/search/types.ts:OWP_SEARCH_PROVIDER_LABELS
- packages/ai/src/env-api-key.ts:LEGACY_ENV_KEYS
## Conflict notes
Keep the fork engine, labels and the AI env-key mapping; upstream deletions of the serpapi provider should not be adopted, and a merge of packages/ai/src/stream.ts must preserve its getEnvApiKey call chain.

### Fork web engines reachable through the catalog role chain
The fork's serpapi and google-ai engines are only selectable through the catalog - the web role chain resolves catalog models, so an engine without a catalog web/<id> row is loadable but unreachable. The rows live in the fork's copy of the catalog web provider rules.
- **Upstream behavior:** Upstream has no catalog rows for the fork's serpapi and google-ai engines, so its web role chain cannot select them.
- **Invariants:**
  - Catalog `web/serpapi` and `web/google-ai` rows survive catalog refreshes and match OWP_PROVIDER_LOADERS keys.
  - Every fork engine ID remains in roleCandidatePool("web", ...) and resolvable by resolveRoleChain.
- **Entry points:**
  - `packages/catalog/src/compat/rules/providers/web.kdl:model "serpapi"`
  - `packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS`
  - `packages/coding-agent/src/config/model-resolver.ts:resolveRoleChain`
- **Test command:** `bun test packages/coding-agent/test/web/search/fork-engines.test.ts`

## Intent
Make the fork's serpapi and google-ai engines actually selectable: the `web` role chain only picks catalog `web/<id>` models, so a loader without a catalog row is unreachable.
## Upstream behavior changed
Upstream `web.kdl` lists only upstream engines; this fork adds the `serpapi` and `google-ai` rows (and regenerated catalog artifacts) so the chain and `OWP_PROVIDER_LOADERS` agree.
## Invariants
- Both `web/serpapi` and `web/google-ai` seed rows remain in the fork catalog copy with zero costs and `kind "search"`.
- IDs match the fork `OWP_PROVIDER_LOADERS` keys; `roleCandidatePool("web", ...)` must contain both.
- `providers.webSearchProvider` / `webSearchOrder` still reach the chain through the settings-layer migration.
## Entry points
- packages/catalog/src/compat/rules/providers/web.kdl:model "serpapi"
- packages/catalog/src/compat/rules/providers/web.kdl:model "google-ai"
- packages/coding-agent/src/web/search/provider.ts:OWP_PROVIDER_LOADERS
- packages/coding-agent/src/config/model-resolver.ts:resolveRoleChain
## Conflict notes
Merge upstream engine rows into the fork's `web.kdl`; never let a catalog refresh overwrite the two fork rows or their loader-matching IDs.

### Plan mode /plan load
- **Upstream behavior:** Upstream plan mode supports /plan, /plan run and /plan list but not loading saved plans into a draft or persisting their provenance.
- **Invariants:**
  - /plan load dispatch keeps the full trailing text as the iteration prompt and guards against plan mode, goal mode, and disabled plan setting.
  - Loaded drafts use `local://<saved-plan-stem>.md` and carry `loadedFrom` provenance across mode changes and session restore.
  - Saved-plan autocomplete for /plan run|load reads live listSavedPlans results.
  - resolvePlanLikePath handles local://, absolute and cwd-relative paths; approved-plan rename is a no-op for identical paths and falls back to copy+unlink on EXDEV.
- **Entry points:**
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:buildPlanArgumentCompletions`
  - `packages/coding-agent/src/modes/interactive-mode.ts:handlePlanLoadCommand`
  - `packages/coding-agent/src/plan-mode/state.ts:PlanModeLoadedFrom`
  - `packages/coding-agent/src/plan-mode/approved-plan.ts:resolvePlanLikePath`
- **Test command:** `bun test packages/coding-agent/test/plan-mode/`

## Intent
Add `/plan load <name>` to reopen a saved plan as a session-local draft and enter plan mode with the source plan's provenance, for review or further refinement.
## Upstream behavior changed
Upstream has no `load` subcommand or `loadedFrom` provenance and resolves only `local://` plan URLs, while the fork also handles absolute/relative plan paths.
## Invariants
- `/plan load` routes to `handlePlanLoadCommand` (trailing iteration text included), refuses in plan/goal mode or when `plan.enabled` is false, and `/plan run|load` autocompletes saved plan names.
- The saved plan is copied to `local://<saved-stem>.md` so report/done files inherit the plan name; `loadedFrom` is recorded in mode data and mode-change history for restore.
- `resolvePlanLikePath` normalizes `local://`, resolves relative paths against cwd and leaves absolute paths alone; rename no-ops for identical paths and falls back to copy+unlink on EXDEV.
## Entry points
- packages/coding-agent/src/slash-commands/builtin-registry.ts:buildPlanArgumentCompletions
- packages/coding-agent/src/modes/interactive-mode.ts:handlePlanLoadCommand
- packages/coding-agent/src/plan-mode/state.ts:PlanModeLoadedFrom
- packages/coding-agent/src/plan-mode/approved-plan.ts:resolvePlanLikePath
## Conflict notes
Keep the fork's `load` subcommand, saved-plan completions, `loadedFrom` field and draft naming; when upstream changes plan path handling, adopt its plumbing without dropping these seams or the ask-mode read-only guard.

### Plan storage project path fix
Forward finalPlanFilePath in approve/save paths so plan.storage=project saves to .omp/plans/
- **Upstream behavior:** Upstream has no plan.storage option and no finalPlanFilePath in approval details; approved plans stay at their session-local path except for optional autosave copies.
- **Invariants:**
  - project storage resolves to <cwd>/.omp/plans/<file>, session storage to local://<file>.
  - Forward finalPlanFilePath from resolve/propose through approval details to approve/save paths.
  - Move the approved plan file with destination-exists guard and EXDEV fallback, and report the saved path.
  - Resolve bare plan names project-first with an ambiguity error when both locations hold the name.
- **Entry points:**
  - `packages/coding-agent/src/plan-mode/storage.ts:getFinalPlanPath`
  - `packages/coding-agent/src/plan-mode/resolve-handler.ts:createPlanApprovalResolveHandler`
  - `packages/coding-agent/src/plan-mode/approved-plan.ts:renameApprovedPlanFile`
  - `packages/coding-agent/src/modes/interactive-mode.ts:InteractiveMode.#approvePlan`
  - `packages/coding-agent/src/modes/controllers/event-controller.ts:EventController.#handleToolExecutionEnd`
- **Test command:** `bun test packages/coding-agent/test/plan-mode/storage.test.ts packages/coding-agent/test/plan-mode/approved-plan.test.ts packages/coding-agent/test/plan-mode/plan-run.test.ts`

## Intent
Make `plan.storage=project` store the approved plan in `<cwd>/.omp/plans/` and make those project plans listable and runnable.
## Upstream behavior changed
Upstream has no `plan.storage` setting and no `finalPlanFilePath` in approval details; it approves the session-local plan in place, with only an optional best-effort autosave copy to `.omp/plans/`.
## Invariants
- `getFinalPlanPath("project")` resolves under `<cwd>/.omp/plans/`; `session` stays `local://<file>`.
- `finalPlanFilePath` flows from resolve/propose through `PlanApprovalDetails` to `handlePlanApproval` and `#approvePlan`.
- Approval moves the file via `renameApprovedPlanFile` (destination guard, EXDEV copy+unlink fallback) and reports the new path.
- Bare-name lookup in `resolveSavedPlan` stays project-first and errors when the name exists in both locations.
## Entry points
- packages/coding-agent/src/plan-mode/storage.ts:getFinalPlanPath
- packages/coding-agent/src/plan-mode/resolve-handler.ts:createPlanApprovalResolveHandler
- packages/coding-agent/src/plan-mode/approved-plan.ts:renameApprovedPlanFile
## Conflict notes
Keep the fork's `finalPlanFilePath` forwarding on all approval paths; upstream's session-only in-place approval must not drop project storage.

### Provider onboarding wizard
- **Upstream behavior:** Upstream ships neither the TUI provider-onboarding wizard nor the fork's add-provider command.
- **Invariants:**
  - Wizard keeps name validation, schema-driven config, and confirm steps before saving.
  - Saving uses addProviderToModelsConfig and refreshes the model registry; cancel hides the overlay.
  - Empty/false values and complex excluded keys stay filtered from the persisted provider config.
- **Entry points:**
  - `packages/coding-agent/src/modes/components/provider-onboarding-wizard.ts:ProviderOnboardingWizard`
  - `packages/coding-agent/src/slash-commands/commands/add-provider.ts:handleAddProviderCommand`
  - `packages/coding-agent/src/config/models-config-writer.ts:addProviderToModelsConfig`

## Intent
Provide an interactive /add-provider flow: validate a provider name, introspect `ProviderConfigSchema` into config fields, confirm, then write models.yml and refresh the registry.
## Upstream behavior changed
Upstream has no `provider-onboarding-wizard.ts` component and no fork-style add-provider command; both files are fork-only additions.
## Invariants
- `ProviderOnboardingWizard` keeps the name -> config -> confirm steps, name regex validation, and `WIZARD_EXCLUDED_KEYS` / curated compat field set.
- The wizard writes through `addProviderToModelsConfig`; the TUI command refreshes the model registry after a successful save and hides its overlay on cancel.
- Esc/matchesAppInterrupt cancels and resolving the overlay promise keeps the command from hanging; empty, undefined and false values are filtered from saved config.
## Entry points
- packages/coding-agent/src/modes/components/provider-onboarding-wizard.ts:ProviderOnboardingWizard
- packages/coding-agent/src/slash-commands/commands/add-provider.ts:handleAddProviderCommand
- packages/coding-agent/src/config/models-config-writer.ts:addProviderToModelsConfig
## Conflict notes
Keep the fork-only wizard and command when upstream touches slash-command registration; port upstream schema changes into `buildProviderFields` rather than dropping the component.

### Install-binary custom command
- **Upstream behavior:** Upstream provides no bundled /install-binary custom command; installing the binary is a separate release concern.
- **Invariants:**
  - Repo root is discovered by walking up to .git and packages/coding-agent from the API cwd.
  - Promotion is an atomic temp-copy + rename + chmod 755 + --version verification, and never rebuilds for the promote subcommand.
  - PATH target selection skips in-repo and shebang-script owp/omp binaries, defaulting to ~/.local/bin/owp.
- **Entry points:**
  - `packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts:InstallBinaryCommand`
  - `packages/coding-agent/src/extensibility/custom-commands/loader.ts:loadBundledCommands`

## Intent
Fork ships a bundled `/install-binary` custom command that builds `packages/coding-agent/dist/owp` and promotes it onto PATH from inside the repo, with `build` and `promote` subcommands.
## Upstream behavior changed
Upstream has no bundled install-binary slash command; binary installation is handled by the release/publish flow instead.
## Invariants
- `InstallBinaryCommand` finds the repo by walking up from the API cwd to `.git` plus `packages/coding-agent`.
- `build` checks native-addon version sentinels, runs `build-binary.ts`, and only prints local/global version comparison without installing.
- Promotion copies `dist/owp` to a temp file and renames atomically (avoiding ETXTBSY), chmods 755, then verifies `--version`; `promote` skips the build.
- Target prefers an existing non-script `owp`/`omp` on PATH outside the repo, otherwise `~/.local/bin/owp`.
## Entry points
- packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts:InstallBinaryCommand
- packages/coding-agent/src/extensibility/custom-commands/loader.ts:loadBundledCommands
## Conflict notes
Keep the fork's bundled command directory when the custom-command loader changes upstream; do not drop it as an unknown bundled command.

### @mariozechner/* loader aliases
Alias graph + bunfs virtual modules relocated upstream into legacy-pi-compat.ts; the loaders only install it
- **Upstream behavior:** Upstream has no legacy scope/subpath shim for plugins that declare @mariozechner or @earendil-works peer dependencies.
- **Invariants:**
  - all three historical scopes canonicalize to @oh-my-pi and resolve against bundled host modules
  - relocated upstream subpaths keep their remaps
  - bundled virtual specifiers are never rewritten as file:// URLs
  - the extension shim is installed before plugin modules are imported
- **Entry points:**
  - `packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:installLegacyPiSpecifierShim`
  - `packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:PI_SCOPE_ALIASES`
  - `packages/coding-agent/src/extensibility/extensions/loader.ts:installLegacyPiSpecifierShim`
  - `packages/coding-agent/src/extensibility/extensions/loader.ts:loadLegacyPiModule`
  - `packages/coding-agent/src/extensibility/custom-commands/loader.ts:loadCustomCommands`
- **Test command:** `bun test test/pi-scope-aliases.test.ts`

## Intent
Let plugins published against historical @mariozechner and @earendil-works scopes load the fork's bundled host modules through one in-process module registry.
## Upstream behavior changed
Upstream does not canonicalize those legacy peer-dependency scopes or relocate their subpaths, so such plugins fail to resolve host packages.
## Invariants
- PI_SCOPE_ALIASES keeps oh-my-pi, mariozechner and earendil-works mapping to the canonical @oh-my-pi scope.
- PI_SUBPATH_REMAPS keeps `pi-ai/utils/oauth` -> `pi-ai/oauth` and `pi-ai/compat` -> `pi-ai` resolving.
- Virtual `omp-legacy-pi-bundled:` specifiers go through the synthetic onLoad, never a `file://` wrapper.
- The extension loader installs the shim before dynamically importing plugin modules.
## Entry points
- packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:installLegacyPiSpecifierShim
- packages/coding-agent/src/extensibility/extensions/loader.ts:installLegacyPiSpecifierShim
- packages/coding-agent/src/extensibility/extensions/loader.ts:loadLegacyPiModule
## Conflict notes
Keep the canonicalization and bundled virtual-module shim; take upstream loader refactors only if install-before-import still holds.

### History reorganization tooling
lifted into `forklift reorg` (npm @whiteblossom/forklift) — no paths owned in this repo
- **Upstream behavior:** Upstream ships no history-reorganization helper; the fork's original in-repo skill/script were removed when the capability moved to the forklift CLI.
- **Invariants:**
  - the retired .omp/skills/reorganize-history paths and .omp/commands/reorganize-fork.md stay deleted
  - history rebuilds are operator-triggered via `forklift reorg`, not part of sync
  - the registry feature owns no paths in this repo
- **Entry points:**
  - `.omp/commands/forklift-rebuild.md:forklift reorg`

## Intent
Keep topic-based history rebuilds available without shipping the retired in-repo skill and script; the capability was lifted into the external `forklift reorg` CLI.
## Upstream behavior changed
Upstream has no such tooling; the fork's former `.omp/skills/reorganize-history/`, `.omp/commands/reorganize-fork.md` and `/reorganize-fork` command were deleted in the forklift cutover (45d420a076).
## Invariants
- The retired reorg paths stay deleted; triage registrations in the registry and AGENT.md must not be read as restore requests.
- History rebuilds happen only through an explicit `forklift reorg`, never during a routine sync.
- The feature keeps no owned in-repo paths and remains documented as an external-CLI capability.
## Entry points
- .omp/commands/forklift-rebuild.md:forklift reorg
## Conflict notes
Keep the CLI wiring and deletion verdict; do not resurrect the legacy skill, script or slash command from pre-cutover history.

### Test filter scope fix
- **Upstream behavior:** Upstream's test helper filters three host roots with a lexical containment check instead of the fork's narrower two-root pathIsWithin filter.
- **Invariants:**
  - Only paths under getAgentDir()/extensions and getPluginsNodeModules() are treated as user-scoped for extension and error filtering.
  - filterUserScoped with keepRoots retains only paths reported inside those roots by pathIsWithin.
- **Entry points:**
  - `packages/coding-agent/test/utils/filter-user-extensions.ts:userScopedDirs`
  - `packages/coding-agent/test/utils/filter-user-extensions.ts:filterUserExtensions`
  - `packages/coding-agent/test/utils/filter-user-extensions.ts:filterUserExtensionErrors`

## Intent
Keep extension-discovery tests isolated from host state by filtering only the roots discovery actually scans for user extensions.
## Upstream behavior changed
Upstream filters three roots with a lexical helper; the fork narrows to the user agent extensions dir plus installed plugin node_modules and uses pathIsWithin.
## Invariants
- filterUserExtensions/filterUserExtensionErrors drop paths under <agent dir>/extensions and getPluginsNodeModules().
- filterUserScoped(keepRoots) keeps only paths inside the supplied roots via pathIsWithin.
## Entry points
- packages/coding-agent/test/utils/filter-user-extensions.ts:userScopedDirs
- packages/coding-agent/test/utils/filter-user-extensions.ts:filterUserExtensions
- packages/coding-agent/test/utils/filter-user-extensions.ts:filterUserScoped
## Conflict notes
Keep the fork's two-root filtering helpers over upstream's three-root lexical version; this helper is test-only and must not change production discovery.

### Unified agent mode cycle (alt+k)
- **Upstream behavior:** Upstream removed the pre-rebuild TUI keybinding and status-line files in its JSX rebuild and binds alt+k to session pinning rather than a unified agent mode cycle.
- **Invariants:**
  - app.mode.cycle keeps alt+k as its default key and routes through InputController to InteractiveMode.cycleAgentMode.
  - The cycle proceeds ask -> debug -> plan -> agent from the derived live mode snapshot, so plan approvals and session restores do not desync it.
  - The status-line mode segment keeps showing the active mode.
- **Entry points:**
  - `packages/tui/src/app-keybindings.ts:KEYBINDINGS`
  - `packages/coding-agent/src/modes/controllers/input-controller.ts:InputController`
  - `packages/coding-agent/src/modes/interactive-mode.ts:cycleAgentMode`
  - `packages/tui/src/status-line/segments.ts:modeSegment`

## Intent
Give the pre-rebuild TUI one alt+k cycle through agent/ask/debug/plan so the mode state is reachable from the keyboard without four separate commands.
## Upstream behavior changed
Upstream rebuilt the TUI as a reactive JSX surface, removed these app-keybindings/status-line files, and binds alt+k to session pinning instead of a mode cycle.
## Invariants
- app.mode.cycle defaults to alt+k and dispatches InputController to InteractiveMode.cycleAgentMode.
- Cycle order stays ask -> debug -> plan -> agent, derived from the live snapshot so plan approvals and restores do not desync it.
- The active mode remains visible in the status-line mode segment.
## Entry points
- packages/tui/src/app-keybindings.ts:KEYBINDINGS
- packages/coding-agent/src/modes/controllers/input-controller.ts:InputController
- packages/coding-agent/src/modes/interactive-mode.ts:cycleAgentMode
- packages/tui/src/status-line/segments.ts:modeSegment
## Conflict notes
Keep the fork pre-rebuild keybinding and status-line files as acknowledged upstream deletions; do not take upstream alt+k session-pin binding. Port mode settings into the centralized registry.

### Session directory event + jiti loader + authHeader fix
- **Upstream behavior:** Upstream has no session_directory extension event and resolves credentials through its shared auth-broker; its session directory is fixed before extensions contribute.
- **Invariants:**
  - The event is emitted once with {type: "session_directory", cwd} before SessionManager.create only when no host sessionManager is supplied; last non-empty sessionDir wins and the SDK path never fires it.
  - ExtensionAPI keeps the typed handler/result and the loader keeps bound API methods plus eager bundled-runtime imports for dynamic and legacy-specifier extensions.
  - Auth-broker config remains a null stub with an empty token path, discoverAuthStorage reloads the local SQLite store, and prewalk restores the same plan-yolo proposal handler after a failed finalize.
- **Entry points:**
  - `packages/coding-agent/src/sdk.ts:createAgentSessionScoped`
  - `packages/coding-agent/src/extensibility/extensions/types.ts:SessionDirectoryResult`
  - `packages/coding-agent/src/extensibility/extensions/loader.ts:ConcreteExtensionAPI`
  - `packages/coding-agent/src/session/auth-broker-config.ts:discoverAuthStorage`
  - `packages/coding-agent/src/session/prewalk.ts:PrewalkCoordinator`
- **Test command:** `bun test test/sdk-session-directory-event.test.ts`

## Intent
Let workspace extensions redirect where a CLI session stores its files, and keep the fork's no-broker credential and plan-yolo seams alive across the upstream rebuild.
## Upstream behavior changed
Upstream fires no pre-session-creation extension event and routes auth through its shared broker resolver; this fork has no broker and binds a session directory from extensions before SessionManager exists.
## Invariants
- `session_directory` fires once with {type,cwd} only when the host did not supply sessionManager (so SDK-loaded extensions never fire it); last non-empty sessionDir wins, empty results are ignored and handler errors are logged.
- ExtensionAPI declares the typed event/result; the loader binds prototype methods and eagerly imports bundled runtime packages so dynamically loaded extensions and legacy specifier aliases resolve.
- Auth-broker config stays a null/stub path with getAuthBrokerTokenFilePath() empty and discoverAuthStorage() reloading local SQLite; prewalk reinstalls the identical plan-yolo proposal handler after a failed finalize.
## Entry points
- packages/coding-agent/src/sdk.ts:createAgentSessionScoped
- packages/coding-agent/src/extensibility/extensions/types.ts:SessionDirectoryResult
- packages/coding-agent/src/session/auth-broker-config.ts:discoverAuthStorage
- packages/coding-agent/src/session/prewalk.ts:PrewalkCoordinator
## Conflict notes
Keep the fork's pre-SessionManager event loop and stubbed broker; upstream's broker discovery and session-manager construction belong to a different architecture, so port unrelated fixes without replacing these seams.

### Cache write token tracking + bin/owp switcher
- **Upstream behavior:** Upstream ships its own CLI entry and usage accounting but no dev/built `bin/owp` switcher or fork cache-token diagnostic doc.
- **Invariants:**
  - OpenAI-compatible usage keeps cacheRead/cacheWrite buckets populated from provider fields and never counts cached tokens twice as input.
  - OWP_DEV=1 runs the source CLI with bun; any other value runs dist/owp.
- **Entry points:**
  - `packages/ai/src/providers/openai-completions.ts:parseChunkUsage`
  - `bin/owp:OWP_DEV`

## Intent
Surface prompt-cache reads/writes in usage and stats for OpenAI-compatible/LiteLLM paths, and give the fork a stable launcher that selects source or built binary.
## Upstream behavior changed
Upstream's `openai-completions.ts` parser now carries the cache accounting; the fork commit added `bin/owp` and the diagnostic doc, so the fork relies on upstream parsing rather than a competing patch.
## Invariants
- `parseChunkUsage` keeps cache-read fallbacks (body fields, `prompt_tokens_details`, header) and cache-write fields (`cache_write_tokens`, DeepSeek/OpenRouter paths) without double-counting input.
- `bin/owp` execs `packages/coding-agent/src/cli.ts` via bun when `OWP_DEV=1`, otherwise the packaged `packages/coding-agent/dist/owp`.
- `docs/cache-token-tracking.md` stays the provider-by-provider contract (which APIs populate cache buckets and LiteLLM streaming requirements).
## Entry points
- packages/ai/src/providers/openai-completions.ts:parseChunkUsage
- bin/owp:OWP_DEV
## Conflict notes
Keep upstream usage-accounting changes and the fork's two-branch launcher; a sync must not replace `bin/owp` with the upstream `omp` entry or drop the diagnostic doc.

### Use jiti with virtualModules in custom command loader
- **Upstream behavior:** Upstream uses native Bun import with no jiti dependency and keeps legacy pi specifier aliasing in legacy-pi-compat.ts.
- **Invariants:**
  - Command modules load via native import with default-export factory validation.
  - A single shared API object is injected into all loaded commands.
  - Bundled commands load first, user/project commands may override them but not each other.
- **Entry points:**
  - `packages/coding-agent/src/extensibility/custom-commands/loader.ts:loadCustomCommands`
  - `packages/coding-agent/src/extensibility/custom-commands/loader.ts:discoverCustomCommands`
  - `packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:installLegacyPiSpecifierShim`
- **Test command:** `bun test packages/coding-agent/test/pi-scope-aliases.test.ts`

## Intent
Originally let custom command modules import workspace packages from any launch directory or compiled binary via jiti virtualModules/aliases; jiti is now dropped and the loader survives with native Bun import plus the legacy-pi-compat alias shim.
## Upstream behavior changed
Upstream loads command modules with native Bun import and relocated the alias graph/bunfs virtual modules into `legacy-pi-compat.ts`; no jiti seam remains.
## Invariants
- `loadCommandModule` uses `import(commandPath)` and validates default-export factories (name, description, execute).
- One shared API (`cwd`, `exec`, `typebox`, `arktype`, `zod`, `pi`) is injected into every command.
- Bundled commands load first; user/project commands override bundled ones but never each other; discovery dedupes resolved paths.
## Entry points
- packages/coding-agent/src/extensibility/custom-commands/loader.ts:loadCustomCommands
- packages/coding-agent/src/extensibility/custom-commands/loader.ts:discoverCustomCommands
- packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:installLegacyPiSpecifierShim
## Conflict notes
Do not restore jiti/virtualModules on rebase; keep upstream's native-import loader with the fork's API injection and override precedence, and keep the alias shim installed by the extensions loader.

### Fix isBunBinary in compiled binary
Predicate relocated upstream to isCompiledBinary() in pi-utils; config.ts never carried it at the pre-rebuild tip either
- **Upstream behavior:** Upstream already provides isCompiledBinary() in pi-utils; the fork's former config.ts isBunBinary Boolean-coercion patch is obsolete.
- **Invariants:**
  - Compiled-binary detection must treat PI_COMPILED and $bunfs, ~BUN or %7EBUN URLs as true.
  - No fork-local isBunBinary in config.ts; consumers use isCompiledBinary from pi-utils.
- **Entry points:**
  - `packages/utils/src/env.ts:isCompiledBinary`
  - `packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:USE_BUNDLED_PI_MODULES`

## Intent
Original fork fix made compiled-binary detection true when Bun injected boolean `PI_COMPILED=true`; the old string comparison was always false and compiled builds took jiti's dev alias path.
## Upstream behavior changed
The predicate now lives upstream as `isCompiledBinary()` in pi-utils, using PI_COMPILED plus `$bunfs`/`~BUN`/`%7EBUN` markers; the fork's old `config.ts:isBunBinary` patch is gone.
## Invariants
- `isCompiledBinary()` returns true for PI_COMPILED (boolean or string) or a compiled `import.meta.url`, false otherwise.
- Do not restore `packages/coding-agent/src/config.ts:isBunBinary`; consumers call the pi-utils predicate.
## Entry points
- packages/utils/src/env.ts:isCompiledBinary
- packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts:USE_BUNDLED_PI_MODULES
## Conflict notes
Take upstream's `isCompiledBinary()` implementation; on `config.ts:isBunBinary` conflicts drop the fork side because the fix converged upstream.

### Build dist/owp as primary output
- **Upstream behavior:** Upstream produces only dist/omp from the build script; the fork also produces an executable dist/owp.
- **Invariants:**
  - dist/owp is copied from the compiled output and chmod 0755.
  - dist/omp matches the compiled output when the cross target uses a different filename.
  - Generated placeholders are reset in finally even if the copy fails.
- **Entry points:**
  - `packages/coding-agent/scripts/build-binary.ts:main`
  - `packages/coding-agent/scripts/build-binary.ts:resolveCrossBuild`
  - `packages/coding-agent/package.json:scripts.build`

## Intent
Emit both `dist/owp` and `dist/omp` from one compiled artifact so the fork's owp binary name and zro's `omp` PATH lookup both work after a release build.
## Upstream behavior changed
Upstream's build script compiles to `dist/omp` only; the fork adds the post-compile copy and chmod of `dist/owp` (and rewrites `dist/omp` when the cross target names a different output).
## Invariants
- After `compileCodingAgent`, `dist/owp` is written from `outputPath` and made executable with mode 0o755.
- `dist/omp` is also kept in sync with `outputPath` when they differ, so both names resolve to the same bytes.
- The copy happens inside `main`'s try/finally so `gen:stats:reset` still restores generated placeholders on failure.
## Entry points
- packages/coding-agent/scripts/build-binary.ts:main
- packages/coding-agent/scripts/build-binary.ts:resolveCrossBuild
- packages/coding-agent/package.json:scripts.build
## Conflict notes
Keep the fork's owp/omp dual-output block in post-compile hunks; take upstream changes to compile flags and cross targets as long as both names remain written.

### Compiled-binary boot fixes (bytecode ESM + addon archive extraction)
Fork-side ports of upstream fixes that landed without syncing: 020ed9fdc1 (compile with format:"esm" so import.meta.resolve in bundled deps survives bytecode lowering) and cc258b1757 (tar.gz embedded-addon extraction in loader-state.js). Both converge with upstream at next sync.
- **Upstream behavior:** Upstream compiles bytecode-enabled ESM bundles and extracts embedded addons; the fork disables bytecode because Bun 1.3.x breaks a bundled child_process binding.
- **Invariants:**
  - compileCodingAgent keeps format:'esm' and bytecode:false with the Bun 1.3.x child_process rationale.
  - Embedded addon extraction is gated on compiled-binary detection, platform/version match, and selected variant; it validates filenames and writes atomically.
- **Entry points:**
  - `packages/coding-agent/scripts/compile-binary.ts:compileCodingAgent`
  - `packages/natives/native/loader-state.js:maybeExtractEmbeddedAddon`

## Intent
Keep compiled-binary boot working after upstream build/natives fixes: bundled dependencies retain ESM `import.meta.resolve`, and embedded native addons are extracted on startup.
## Upstream behavior changed
Upstream compiles with `format:"esm", bytecode:true` (020ed9fdc1) and ships embedded-addon extraction (cc258b1757); the fork keeps `bytecode:false` because Bun 1.3.x bytecode drops the `child_process` default-import binding in @puppeteer/browsers, breaking web search and fresh browser launches.
## Invariants
- `compileCodingAgent` retains `format:"esm"` so `import.meta.resolve` in bundled dependencies survives compilation.
- `bytecode:false` stays until an A/B proves `bytecode:true` keeps `owp search --provider=google-ai` and the browser fresh-launch path working; pin the release Bun version.
- `loader-state.js` extracts an embedded addon only on a compiled binary with matching platform tag/version and a missing or stale selected variant; filenames are validated and writes are atomic.
## Entry points
- packages/coding-agent/scripts/compile-binary.ts:compileCodingAgent
- packages/natives/native/loader-state.js:maybeExtractEmbeddedAddon
## Conflict notes
Keep the fork's `bytecode:false` and its rationale against upstream re-enabling bytecode; take upstream's addon extraction improvements (already converged on zstd frames).

### Fix plan-mode approval UI + omp bin entry + ETXTBSY fix
- **Upstream behavior:** Upstream has no `owp` bin entry and does not carry the fork's plan-approval dispatch or temp-rename install-binary promotion.
- **Invariants:**
  - both `owp` and `omp` resolve to src/cli.ts in package.json
  - plan approval payloads from propose dispatch or resolve results reach handlePlanApproval
  - install-binary writes a temp file, chmods it and renames over the target before verifying --version
  - bash interceptor head/tail stripping behavior stays tested
- **Entry points:**
  - `packages/coding-agent/package.json:bin`
  - `packages/coding-agent/src/modes/controllers/event-controller.ts:#handleToolExecutionEnd`
  - `packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts:InstallBinaryCommand`
  - `packages/coding-agent/test/tools/bash-interceptor.test.ts:BashTool head/tail stripping`
- **Test command:** `bun test test/tools/bash-interceptor.test.ts`

## Intent
Preserve the `owp` bin alias plus the grouped plan-approval dispatch and ETXTBSY-safe binary promotion the launcher and install flows rely on.
## Upstream behavior changed
Upstream's coding-agent package exposes only the `omp` bin; the fork adds `owp`, and its registered plan-approval/install paths diverge from upstream's versions.
## Invariants
- package.json `bin` maps both `owp` and `omp` to src/cli.ts.
- Plan approval details from the `xd://propose` write dispatch and from `resolve` sourceResultDetails still reach handlePlanApproval.
- install-binary promotes through temp copy + chmod 755 + rename so replacing a running binary does not hit ETXTBSY, then verifies `--version`.
## Entry points
- packages/coding-agent/package.json:bin
- packages/coding-agent/src/modes/controllers/event-controller.ts:#handleToolExecutionEnd
- packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts:InstallBinaryCommand
- packages/coding-agent/test/tools/bash-interceptor.test.ts:BashTool head/tail stripping
## Conflict notes
Keep the fork's bin alias, approval dispatch, temp-rename promotion and test; dropping them loses the launcher/approval path.

### Google search provider + hashline recovery + mode fixes
Hashline editing itself was nativized upstream (crates/pi-edit modes/hashline) — the fork's JS pipeline (packages/hashline + edit/hashline executors) was retired in favor of the native engine; the fork keeps the MiMo edit mode on top of it.
- **Upstream behavior:** Upstream's generic web search has no CAPTCHA wait/error behavior or timeout setting and relies on its native hashline engine rather than the fork's retired JS pipeline.
- **Invariants:**
  - captcha behavior defaults to wait and timeout defaults to 90s, clamped to 10..300
  - explicitly selected search providers fail immediately rather than falling through
  - Google AI-Mode selector set 2025-05-aim remains available for answer/source extraction
  - pi-peon extension and owp-developer skill remain workspace-loaded assets
- **Entry points:**
  - `packages/coding-agent/src/web/search/index.ts:executeSearch`
  - `packages/coding-agent/src/web/search/providers/base.ts:SearchParams`
  - `.omp/extensions/pi-peon/index.ts:piPeon`

## Intent
Keep the fork's Google AI-Mode search extraction with manual CAPTCHA handling, the pi-peon sound-pack extension, the owp-developer skill, and the fork's mode/search fixes on top of upstream's native edit engine.
## Upstream behavior changed
Upstream nativized hashline editing and has no CAPTCHA behavior/timeout knobs or Google AI-Mode selector catalog in the generic web-search layer.
## Invariants
- executeSearch reads providers.webSearchCaptchaBehavior and providers.webSearchCaptchaTimeout, defaults to wait/90s and clamps the timeout to 10..300 seconds.
- SearchParams keeps captchaBehavior, captchaTimeout and onUpdate so progress/countdown messages reach the tool stream, and explicit provider failures surface immediately instead of falling through.
- google-selectors.json keeps the `2025-05-aim` set for AI Mode (udm=50) answer and source extraction.
- The workspace-loaded pi-peon extension and owp-developer skill keep their config/install/picker wiring and debugging references.
## Entry points
- packages/coding-agent/src/web/search/index.ts:executeSearch
- packages/coding-agent/src/web/search/providers/base.ts:SearchParams
- .omp/extensions/pi-peon/index.ts:piPeon
## Conflict notes
Keep the fork's CAPTCHA settings, selector catalog and workspace assets; hashline is native upstream, so never restore the retired JS hashline pipeline.

### Upstream-deleted module stubs
Minimal stubs for upstream-deleted modules required by OWP features
- **Upstream behavior:** Upstream deleted approval.ts, output-schema-validator.ts and sanitize-text.ts in its reorganized tree; the fork retains its own implementations.
- **Invariants:**
  - Approval policies, tier ordering and cached grants resolve as before for fork callers of approval.ts.
  - buildOutputValidator returns memoized JSON-Schema validators with section metadata, and sanitizeTextDeep copies only when a string changed.
- **Entry points:**
  - `packages/coding-agent/src/tools/approval.ts:resolveApprovalFromContext`
  - `packages/coding-agent/src/tools/output-schema-validator.ts:buildOutputValidator`
  - `packages/utils/src/sanitize-text.ts:sanitizeTextDeep`

## Intent
Keep modules upstream deleted but still imported by fork features, so the pre-rebuild tree typechecks and its behavior stays reachable.
## Upstream behavior changed
Upstream removed these paths in its reorganization; the fork keeps working copies rather than empty placeholders.
## Invariants
- Approval resolution still normalizes allow/deny/prompt policies, capability tiers and remember-grants.
- Output validation still builds cached JSON-Schema validators for sections and incremental yields.
- sanitizeText/sanitizeTextDeep strip control and ANSI sequences without mutating their inputs.
## Entry points
- packages/coding-agent/src/tools/approval.ts:resolveApprovalFromContext
- packages/coding-agent/src/tools/output-schema-validator.ts:buildOutputValidator
- packages/utils/src/sanitize-text.ts:sanitizeTextDeep
## Conflict notes
Keep the fork copies when upstream deletes these paths; if upstream reintroduces them, port the fork behaviors before dropping the copies.

### sync-upstream skill and script
legacy skill dir retired; the harness now lives in npm @whiteblossom/forklift and renders into this repo
- **Upstream behavior:** Upstream has no forklift registry, feature rule, or fork-sync harness because those belong to npm @whiteblossom/forklift, which renders its instructions into this repo.
- **Invariants:**
  - harness.sync_command remains "forklift sync" and every feature keeps its owned_paths in the registry.
  - The rule stays non-alwaysApply with modes/tui/ai and sdk.ts globs so shared-file edits trigger the owned-symbol reminder.
  - forklift render regenerates the rendered sync skill from the registry rather than hand-edited copies.
- **Entry points:**
  - `.forklift/registry.yaml:features`
  - `.forklift/registry.yaml:harness.sync_command`
  - `.omp/rules/owp-feature-registry.md:globs`

## Intent
Keep the fork sync harness wiring: the registry is the single source of truth for owned paths and the rule reminds agents to update it when shared files change.
## Upstream behavior changed
Upstream has no forklift registry, feature rule, or fork-sync harness; the legacy skill directory was retired and the harness now lives in npm @whiteblossom/forklift.
## Invariants
- Registry harness.sync_command stays forklift sync and the registry keeps every feature owned_paths record.
- The rule stays non-alwaysApply with the modes/tui/ai/sdk.ts globs so edits trigger the owned-symbol reminder.
- forklift render regenerates the rendered skill from the registry.
## Entry points
- .forklift/registry.yaml:features
- .forklift/registry.yaml:harness.sync_command
- .omp/rules/owp-feature-registry.md:globs
## Conflict notes
Keep the fork side of registry and rule hunks; upstream has no counterpart to merge. Never accept a hunk that deletes ownership records or the render reminder.

### feature-checklist extension
Loaded at runtime by the extension loader from the workspace .omp/extensions directory; never imported, so the import-liveness check cannot apply. The .generated.ts sibling is rewrite-owned by forklift render/install.
- **Upstream behavior:** Upstream has no OWP feature registry, fork-features table or compliance-reminder workspace extension.
- **Invariants:**
  - The agent_end handler fires only when no messages are pending and posts non-triggering reminders for shared-file edits, unlisted src commits and unregistered committed src files.
  - All audit constants come from the forklift-rewritten owp-checklist.generated.ts, never from hand-maintained duplicates.
  - The extension stays runtime-loaded from workspace .omp/extensions and is exempt from import-liveness checks.
- **Entry points:**
  - `.omp/extensions/feature-checklist.ts:default`
  - `.omp/extensions/owp-checklist.generated.ts:SHARED_FILES`
  - `.omp/extensions/owp-checklist.generated.ts:UPSTREAM_RANGE`

## Intent
Give agents runtime compliance reminders so OWP symbol ownership, the fork-features table and the registry stay updated when shared files change.
## Upstream behavior changed
Upstream has no OWP registry, fork-features table or workspace extension that audits commits against them.
## Invariants
- The agent_end handler skips while messages are pending and emits non-triggering messages for: uncommitted shared-file edits without SKILL_DOC, recent src commits absent from the fork doc, and committed src files missing from registry features/divergences.
- SHARED_FILES, SRC_PATHS, UPSTREAM_RANGE, REGISTRY, SKILL_DOC and FORK_DOC_PATH come from owp-checklist.generated.ts, which forklift render/install rewrites from .forklift/registry.yaml.
- It is loaded by path from workspace .omp/extensions, never imported, so import-liveness checks do not apply.
## Entry points
- .omp/extensions/feature-checklist.ts:default
- .omp/extensions/owp-checklist.generated.ts:SHARED_FILES
- .omp/extensions/owp-checklist.generated.ts:UPSTREAM_RANGE
## Conflict notes
Keep the fork extension and regenerate its .generated.ts sibling from the registry; never hand-merge generated constants or invent a test/import for a runtime-loaded extension.

### Restore-hint sentinel path in pi-utils
getRestoreHintSnoozeFile() lives beside the other OWP dir helpers in pi-utils; the session-presence extension (/restore-sessions flow) reads the sentinel mtime to silence its startup hint, so the accessor is registered next to it rather than inside the extension.
- **Upstream behavior:** Upstream pi-utils exposes no restore-hint sentinel path and has no session-presence hint gating.
- **Invariants:**
  - Sentinel path is state/restore-hint-snooze under the XDG state root (~/.omp/state by default).
  - A recent sentinel mtime suppresses the startup hint; the extension decides when to fire the hint.
- **Entry points:**
  - `packages/utils/src/dirs.ts:getRestoreHintSnoozeFile`
  - `.omp/extensions/session-presence/index.ts:restoreHintSnoozeFile`

## Intent
Provide the shared path accessor for the `/restore-sessions` snooze sentinel that gates the session-presence startup hint.
## Upstream behavior changed
Upstream `dirs.ts` has no restore-hint accessor; the fork adds `getRestoreHintSnoozeFile()` beside the other OWP path helpers, while the extension resolves the same path inline because installed binaries may bundle older pi-utils.
## Invariants
- Accessor resolves `state/restore-hint-snooze` under the XDG state dir (default `~/.omp/state/restore-hint-snooze`).
- A sentinel newer than 10 minutes silences the startup hint (at least two dead sessions); the extension, not pi-utils, owns the hint decision.
## Entry points
- packages/utils/src/dirs.ts:getRestoreHintSnoozeFile
- .omp/extensions/session-presence/index.ts:restoreHintSnoozeFile
## Conflict notes
Keep the fork accessor in `dirs.ts`; if upstream changes path resolution, port it but preserve the sentinel filename and XDG `state` category.

### Cast node Blob to Web Blob for tsgo
streams.ts was renamed upstream to stream.ts; the writethrough seam now takes BunFile so the cast is moot
- **Upstream behavior:** Upstream renamed streams.ts to stream.ts and made the writethrough seam take BunFile, removing the need for a node-to-Web Blob cast.
- **Invariants:**
  - ChildProcess.blob() returns a Web Blob built from bytes and honors the nothrow/clean-exit contract.
  - Stream utilities stay in packages/utils/src/stream.ts.
  - No node Blob cast or Blob-taking writethrough seam is reintroduced; ConcatSink buffer retention stays fixed.
- **Entry points:**
  - `packages/utils/src/ptree.ts:ChildProcess.blob`
  - `packages/utils/src/stream.ts:ConcatSink`

## Intent
Was a type-only workaround making `ChildProcess.blob()` typecheck under tsgo where Node's Blob type diverged from the Web Blob expected by the stream seam.
## Upstream behavior changed
Upstream renamed `streams.ts` to `stream.ts`, changed the writethrough seam to take `BunFile`, and `ChildProcess.blob()` now builds a Web Blob from bytes, so the cast is obsolete.
## Invariants
- `ChildProcess.blob()` returns a Web `Blob` from `#readOutputBytes(true)` and awaits clean exit unless nothrow.
- Stream utilities live in `packages/utils/src/stream.ts`, not `streams.ts`.
- Do not reintroduce an `as unknown as Promise<Blob>` cast or a Blob-taking writethrough seam; keep the ConcatSink memory-retention work.
## Entry points
- packages/utils/src/ptree.ts:ChildProcess.blob
- packages/utils/src/stream.ts:ConcatSink
## Conflict notes
Take upstream's `stream.ts` naming and BunFile seam; drop the fork's cast if a rebase resurfaces it, but keep the fork's buffer-retention changes.

### mise.toml + native rebuild docs
- **Upstream behavior:** Upstream carries no mise.toml and pins its toolchain in other files; the fork adds this file and documents the post-bump native rebuild.
- **Invariants:**
  - Keep the pinned bun 1.4.3, rust nightly-2026-10-06, zig 0.14.0, bazelisk 1.25.0, cmake 4.4.2 and difftastic versions.
  - Keep OWP_DEV=1 and bin plus packages/coding-agent/dist on PATH.
  - Rebuild the native addon on a version bump so its release stamp matches the package version.
- **Entry points:**
  - `mise.toml:tools`
  - `mise.toml:env`
  - `docs/maintaining-owp-fork.md:Toolchain`

## Intent
Pin the toolchain used for native rebuilds so a sync cannot silently break the addon build on a wrong Bun or Rust version.
## Upstream behavior changed
Upstream ships no `mise.toml`; the fork adds it and documents `mise install` plus `mise exec -- bun --cwd=packages/natives run build` after a pin bump.
## Invariants
- Keep the bun, rust, zig, bazelisk, cmake and difftastic pins aligned with upstream's toolchain files.
- Keep `OWP_DEV=1` and the `bin` and `packages/coding-agent/dist` PATH additions.
- Rebuild the native addon after a bump; its version stamp is checked by the loader.
## Entry points
- mise.toml:tools
- mise.toml:env
- docs/maintaining-owp-fork.md:Toolchain
## Conflict notes
Upstream has no mise.toml, so keep the fork file and its pins on any conflict.

### Bazel build config (hermetic PATH, crate annotations)
- **Upstream behavior:** Upstream relies on hardcoded PATH values in crate annotations rather than forwarding the host PATH through Bazel's action env.
- **Invariants:**
  - Both strict action env and --action_env=PATH remain enabled in .bazelrc.
  - opusic-sys and blake3 annotations do not override PATH.
  - Crate annotations that intentionally carry their own PATH stay untouched.
- **Entry points:**
  - `.bazelrc:build --action_env=PATH`
  - `MODULE.bazel:crate.annotation(opusic-sys)`
  - `MODULE.bazel:crate.annotation(blake3)`

## Intent
Let native-addon Bazel builds find cmake/make from the host PATH (mise, nix, homebrew, system packages) instead of hardcoded system directories.
## Upstream behavior changed
Upstream hardcodes PATH in the `opusic-sys` and `blake3` crate annotations and has no `build --action_env=PATH`; the fork adds that flag and removes those two PATH overrides.
## Invariants
- `.bazelrc` keeps `build --incompatible_strict_action_env` together with `build --action_env=PATH`.
- `MODULE.bazel` does not set a hardcoded `PATH` for `opusic-sys` or a `build_script_env` PATH for `blake3`; both inherit the action env.
- Other annotations that still need explicit PATH (for example tree-sitter and the arm64 ring annotation) keep their entries.
## Entry points
- .bazelrc:build --action_env=PATH
- MODULE.bazel:crate.annotation(opusic-sys)
- MODULE.bazel:crate.annotation(blake3)
## Conflict notes
Keep the fork's `--action_env=PATH` and removed PATH overrides over upstream's hardcoded annotations; retain upstream changes to unrelated cargo-bazel and rust settings.

### Add .gitnexus, .claude/, CLAUDE.md to .gitignore
- **Upstream behavior:** Upstream .gitignore does not ignore the fork's skill-install targets, generated checklist, binaries directory, or fork-named Bazel output.
- **Invariants:**
  - Skill-install outputs .claude/, .agents/, and skills-lock.json remain untracked.
  - .omp/extensions/owp-checklist.generated.ts, packages/coding-agent/binaries/, and /bazel-oh-wiblo-pi remain ignored.
- **Entry points:**
  - `.gitignore:.claude/`
  - `.gitignore:.agents/`
  - `.gitignore:skills-lock.json`

## Intent
Keep fork-local agent tooling and build output out of git status: skill-install targets (`.claude/`, `.agents/`), `skills-lock.json`, forklift-generated files, and fork-specific binaries/Bazel output.
## Upstream behavior changed
Upstream's `.gitignore` has none of these fork-local entries, and upstream moved its workspace from `.claude/` to `.omp/`, where the fork still uses `.claude/` as a skill-install target.
## Invariants
- `.claude/`, `.agents/`, `skills-lock.json`, and `.omp/extensions/owp-checklist.generated.ts` stay ignored as locally installed or regenerated artifacts.
- `packages/coding-agent/binaries/` and `/bazel-oh-wiblo-pi` stay ignored alongside upstream's dist and bazel entries.
## Entry points
- .gitignore:.claude/
- .gitignore:.agents/
- .gitignore:skills-lock.json
- .gitignore:.omp/extensions/owp-checklist.generated.ts
## Conflict notes
Merge upstream `.gitignore` edits rather than taking them wholesale; retain the fork's ignore lines, especially `.claude/` against upstream's move to `.omp/`.

### Deduplicate slash command autocomplete
- **Upstream behavior:** Upstream's prompt-template autocomplete emitted colliding entries and did not reserve builtin aliases.
- **Invariants:**
  - prompt templates whose name matches a command or alias are filtered out
  - all command sources keep their existing precedence in the autocomplete provider
  - file-command argument hints stay normalized
- **Entry points:**
  - `packages/coding-agent/src/modes/interactive-mode.ts:InteractiveMode.#rebuildSlashCommandAutocomplete`
  - `packages/coding-agent/src/modes/interactive-mode.ts:InteractiveMode.#buildPendingSlashCommands`
- **Test command:** `bun test test/available-commands.test.ts test/interactive-mode-prompt-template-autocomplete.test.ts`

## Intent
Surface discovered prompt templates in slash autocomplete without duplicating command names or aliases already owned by builtin, hook, custom, skill or file commands.
## Upstream behavior changed
Upstream's surfaced prompt templates collided with builtin commands and aliases, producing duplicate picker entries such as `/exit` and `/models`.
## Invariants
- #rebuildSlashCommandAutocomplete collects reserved names and aliases from pending and file commands before adding templates.
- The provider still receives builtin, hook, custom, skill, file and prompt-template commands in the existing order.
- File-command argument hints remain normalized for the picker.
## Entry points
- packages/coding-agent/src/modes/interactive-mode.ts:InteractiveMode.#rebuildSlashCommandAutocomplete
- packages/coding-agent/src/modes/interactive-mode.ts:InteractiveMode.#buildPendingSlashCommands
## Conflict notes
Keep the fork's reserved-name filter; take upstream autocomplete refactors only while the dedup assertions still hold.

### Add serpapi, gemini, codex to settings-defs
- **Upstream behavior:** Upstream deleted the pre-rebuild settings-defs.ts and derives provider options from the centralized registry, so the fork's old static option list has no upstream counterpart.
- **Invariants:**
  - serpapi, gemini and codex remain selectable web-search engines in the Providers settings tab
  - option derivation stays schema/runtime-driven rather than restoring a static provider list
  - settings-defs.ts remains registered as an acknowledged pre-rebuild TUI port
- **Entry points:**
  - `packages/tui/src/overlays/settings-defs.ts:getAllSettingDefs`

## Intent
Make the serpapi, gemini and codex web-search engines selectable in the Settings -> Providers UI instead of being only config-loadable.
## Upstream behavior changed
Upstream rebuilt packages/tui as a reactive pi-tui and deleted this pre-rebuild settings-defs.ts; its options are now derived at runtime from the centralized settings registry/schema.
## Invariants
- The Providers tab still offers serpapi, gemini and codex engine choices through the current schema/runtime-derived option path.
- getAllSettingDefs keeps deriving string submenus from schema metadata; the deleted static `_OPTION_PROVIDERS` rows are not reintroduced.
- The file stays an acknowledged port on the fork's pre-rebuild TUI alongside its settings-scope/revert additions.
## Entry points
- packages/tui/src/overlays/settings-defs.ts:getAllSettingDefs
## Conflict notes
Keep the three engine choices; when upstream's rebuilt TUI conflicts, port the choices into its settings registry rather than restoring the deleted static list.

### Add /refresh-models slash command
- **Upstream behavior:** Upstream does not define a /refresh-models command, so the fork's builtin-registry spec is its only source.
- **Invariants:**
  - An unknown provider argument is reported with available providers and no refresh is attempted.
  - A successful refresh is online, awaited and reported back through runtime.output before the command is consumed.
- **Entry points:**
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY`
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:executeBuiltinSlashCommand`
  - `packages/coding-agent/src/config/model-registry.ts:refreshProvider`

## Intent
Give users a TUI command to force re-fetch model discovery for all providers or one named provider.
## Upstream behavior changed
Upstream has no /refresh-models command; the fork's original command was lost and restored against the current runtime contract.
## Invariants
- /refresh-models [provider] validates the name against getDiscoverableProviders and calls refreshProvider(provider, "online").
- With no argument it calls registry.refresh("online") and prints a per-provider model count/status summary.
## Entry points
- packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY
- packages/coding-agent/src/slash-commands/builtin-registry.ts:executeBuiltinSlashCommand
- packages/coding-agent/src/config/model-registry.ts:refreshProvider
## Conflict notes
Keep the fork command spec with runtime.session/runtime.output and commandConsumed; port upstream changes to the surrounding registry array.

### MiMo-Code edit mode
Fork-only edit mode (exact-match replacer chain ported from MiMo-Code), running as a JS branch inside the upstream-native edit tool; mimo-model auto-selection in resolveEditMode
- **Upstream behavior:** Upstream has no mimo edit mode or MiMo model auto-selection and deleted the pre-rebuild TUI edit renderer in its JSX rebuild.
- **Invariants:**
  - resolveEditMode selects "mimo" for mimo-class models when edit.mode is hashline, unless PI_EDIT_VARIANT pins the mode or PI_STRICT_EDIT_MODE is set.
  - mimoReplace requires an exact match first and only uses the replacer chain to produce a closest-match hint on failure.
  - The TUI edit renderer accepts "mimo" as an EditMode and the native edit tool keeps the JS branch.
- **Entry points:**
  - `packages/coding-agent/src/edit/modes/mimo.ts:mimoReplace`
  - `packages/coding-agent/src/utils/edit-mode.ts:resolveEditMode`
  - `packages/coding-agent/src/edit/index.ts:EditTool`
  - `packages/tui/src/tools/edit.ts:EditMode`
- **Test command:** `bun test test/edit-mode.test.ts`

## Intent
Port MiMo-Code exact-match replacer chain as a JS edit mode inside the upstream-native edit tool, with automatic selection for MiMo models.
## Upstream behavior changed
Upstream edit tool has no mimo mode; its mode set is replace/patch/hashline/apply_patch/sloppy and the pre-rebuild TUI edit renderer was deleted in the JSX rebuild.
## Invariants
- resolveEditMode returns mimo for mimo-class models when edit.mode is hashline, unless PI_EDIT_VARIANT pins the mode or PI_STRICT_EDIT_MODE is set.
- mimoReplace tries an exact match first and uses normalized replacers only to build a closest-match hint.
- The TUI renderer recognizes the mimo EditMode variant.
## Entry points
- packages/coding-agent/src/edit/modes/mimo.ts:mimoReplace
- packages/coding-agent/src/utils/edit-mode.ts:resolveEditMode
- packages/coding-agent/src/edit/index.ts:EditTool
- packages/tui/src/tools/edit.ts:EditMode
## Conflict notes
Keep the fork mimo branch and model auto-selection; merge upstream native edit changes around it. The pre-rebuild TUI edit file is an acknowledged port, so do not accept its deletion.

### Archive skill-group-toggle openspec spec
- **Upstream behavior:** Upstream has no archived skill-group-toggle spec and rebuilt the TUI that the requirements describe.
- **Invariants:**
  - Spec requirements stay as documentation for repo -> author -> dir fallback, tag axis, synthetic disable keys and individual-skill overrides.
  - Live grouping behavior remains in isSkillDisabledByGroup, toggleSkillGroup and the dashboard grouping-axis cycle rather than in the archived file.
  - Group headers toggle synchronously with mixed-state rendering; ungrouped skills and non-skill extensions are unaffected by group toggles.
- **Entry points:**
  - `openspec/specs/skill-group-toggle/spec.md:Requirement: Skills are grouped by metadata.repo as primary axis`
  - `openspec/specs/skill-group-toggle/spec.md:Requirement: Individual skill toggle overrides group disabled state`
  - `packages/coding-agent/src/modes/components/extensions/state-manager.ts:isSkillDisabledByGroup`
  - `packages/tui/src/overlays/extensions/extension-dashboard.ts:toggleSkillGroup`
  - `packages/tui/src/overlays/extensions/extension-list.ts:cycleGroupingAxis`

## Intent
Preserve the archived requirements that specified the fork's skill-grouping UI as historical evidence for why live grouping behavior exists.
## Upstream behavior changed
Upstream carries no such openspec archive and rebuilt the TUI surface; the fork keeps this spec as documentation while the behavior lives in the older TUI/capability modules.
## Invariants
- Grouping falls back repo -> author -> directory per skill, with tag as a fourth axis; synthetic skill-repo/author/dir/tag keys in disabledExtensions disable matching skills unless an individual skill:<name> entry overrides.
- Dashboard group headers show counts and mixed state and toggle synchronously before disk reload; `tag:<value>` search tokens AND together with fuzzy text; ungrouped skills and non-skill extensions stay flat and unaffected.
- Installers stamp repo/author/tags into SKILL.md frontmatter only when absent; the archived file is a record, not live enforcement.
## Entry points
- openspec/specs/skill-group-toggle/spec.md:Requirement: Skills are grouped by metadata.repo as primary axis
- openspec/specs/skill-group-toggle/spec.md:Requirement: Individual skill toggle overrides group disabled state
- packages/coding-agent/src/modes/components/extensions/state-manager.ts:isSkillDisabledByGroup
- packages/tui/src/overlays/extensions/extension-dashboard.ts:toggleSkillGroup
## Conflict notes
Keep the archived spec on the fork side if upstream removes it; do not treat its scenarios as a live test target and do not overwrite the live grouping code with spec text.

### Rediscover skills on /new after ECC toggles
newSession() re-runs discovery through the existing refresh seam, gated on skills.rediscoverOnNewSession
- **Upstream behavior:** Upstream starts new sessions from cached discovery and has no toggle-gated skill re-scan on /new.
- **Invariants:**
  - Re-scan happens only when skills.rediscoverOnNewSession is true and the sorted disabledExtensions key changed.
  - Unchanged-key and disabled branches both reset the capability cache and rebuild the same system prompt.
- **Entry points:**
  - `packages/coding-agent/src/session/agent-session.ts:refreshSkills`
  - `packages/coding-agent/src/sdk.ts:discoverSkills`
  - `packages/coding-agent/src/config/settings-schema.ts:skills.rediscoverOnNewSession`
- **Test command:** `bun test packages/coding-agent/test/session/skill-rediscovery-new-session.test.ts`

## Intent
Re-run skill discovery on `/new` so mid-session ECC/toggle changes to `disabledExtensions` take effect in the new session's prompt.
## Upstream behavior changed
Upstream rebuilds from cached discovery; the fork adds `skills.rediscoverOnNewSession` (default true), a discovery-key comparison on `/new`, and threads `disabledExtensions` into `discoverSkills`.
## Invariants
- Gate is the setting plus a changed sorted `disabledExtensions` key; unchanged key resets capability cache and rebuilds the base prompt without a disk scan.
- `refreshSkills()` updates the key and delegates to SessionTools, which gates the disk load on `skillsReloadable`.
- `settings-schema.ts` was removed upstream for the centralized settings registry; port this setting there at the next sync rather than restoring the file.
## Entry points
- packages/coding-agent/src/session/agent-session.ts:refreshSkills
- packages/coding-agent/src/sdk.ts:discoverSkills
- packages/coding-agent/src/config/settings-schema.ts:skills.rediscoverOnNewSession
## Conflict notes
Keep the `/new` gate and `disabledExtensions` threading; when `settings-schema.ts` is gone upstream, migrate the setting into `config/all-settings.ts` + `config/registry.ts`.

### Native bridge for code summaries (crates/pi-natives)
N-API bridge exposing pi-ast's code-summary and parse-status seams to TS (packages/coding-agent/src/tools/read-summary.ts, packages/coding-agent/src/edit/auto-repair.ts). Content tracks upstream's crates/natives/src/summary.rs verbatim apart from the fork's crate naming (pi_ast vs omp_ast).
- **Upstream behavior:** Upstream moved this bridge to crates/natives/src/summary.rs under renamed omp-* crates; the fork retains the pre-rename pi-natives path and crate tokens.
- **Invariants:**
  - n-API exports parse_code_status, summarize_code and summarize_code_async keep their option/result shapes.
  - summarize_code_async does the parse off-thread; summarize_code is synchronous.
  - Content matches upstream modulo pi_ast vs omp_ast tokens, and the TS consumers in read-summary.ts and edit/auto-repair.ts keep resolving.
- **Entry points:**
  - `crates/pi-natives/src/summary.rs:parse_code_status`
  - `crates/pi-natives/src/summary.rs:summarize_code_async`
  - `packages/coding-agent/src/tools/read-summary.ts:trySummarize`
- **Test command:** `cargo check -p omp-natives`

## Intent
Expose pi-ast structural summaries and parse status to TypeScript via n-API so read-summary renders compact file outlines and edit auto-repair checks parse regressions cheaply.
## Upstream behavior changed
Upstream renamed crates to omp-* and moved the file to `crates/natives/src/summary.rs` (35d76ddd82); the fork keeps the pi-* layout and re-synced content with only crate-token differences.
## Invariants
- Keep exports `parse_code_status`, `summarize_code`, `summarize_code_async` with unchanged option/result shapes (1-based inclusive segments, parsed flag, canonical language).
- `summarize_code_async` runs the parse on libuv's thread pool; the sync variant blocks the calling thread.
- Calls stay on `pi_ast::summary` (not `omp_ast::`) until the deferred 107-file crate rename is adopted.
- TS consumers `read-summary.ts:trySummarize` and `edit/auto-repair.ts` keep using `@oh-my-pi/pi-natives`.
## Entry points
- crates/pi-natives/src/summary.rs:parse_code_status
- crates/pi-natives/src/summary.rs:summarize_code_async
- packages/coding-agent/src/tools/read-summary.ts:trySummarize
## Conflict notes
Keep upstream's summary.rs body verbatim except `pi_ast` vs `omp_ast` tokens; do not adopt the omp-* rename piecemeal, and keep the macOS zlob/zig workaround in Cargo.toml/build-native.ts rather than here.

### OWP workspace and plans
- **Upstream behavior:** Upstream's .omp/ tree has no fork extensions, saved plans, rules or settings.json and dropped .omp/rules/ entirely.
- **Invariants:**
  - Project settings keep plan.storage set to project.
  - The sticky .omp/rules/owp-feature-registry.md rule survives upstream deletion of that directory.
  - Fork extensions and saved plans remain under .omp/extensions/ and .omp/plans/.
- **Entry points:**
  - `.omp/settings.json:plan.storage`
  - `.omp/rules/owp-feature-registry.md:description`
  - `.omp/extensions/plan-author/index.ts:default`
  - `.omp/extensions/plan-report/plan-report.ts:processPlanCompletion`
  - `.omp/extensions/session-presence/index.ts:default`

## Intent
Keep the fork's project-local agent workspace: extension code, saved plans, sticky rules and the project plan-storage setting the other features depend on.
## Upstream behavior changed
Upstream `.omp/` carries commands, skills and tools but no extensions, plans, rules or settings.json; upstream deleted `.omp/rules/` while the fork keeps it.
## Invariants
- `.omp/settings.json` keeps `plan.storage: project`.
- `.omp/rules/owp-feature-registry.md` survives upstream's deletion of `.omp/rules/`.
- Fork extensions and `.omp/plans/` content stay fork-owned.
## Entry points
- .omp/settings.json:plan.storage
- .omp/rules/owp-feature-registry.md:description
- .omp/extensions/plan-author/index.ts:default
- .omp/extensions/plan-report/plan-report.ts:processPlanCompletion
## Conflict notes
Keep the fork's `.omp/` workspace on deletion hunks; do not let upstream's `.omp/` tree replace these owned paths.

### OWP Claude workspace
- **Upstream behavior:** Upstream removed .claude/ in favor of .omp/; the fork retains it only as an ignored Claude Code install target.
- **Invariants:**
  - .claude/ remains untracked/gitignored across rebases.
  - Forklift skills continue to install into .claude/skills/ without duplicating canonical .omp/skills sources.
  - skill-installer keeps the Claude project-editor mapping to .claude/skills/.
- **Entry points:**
  - `.omp/skills/skill-installer/SKILL.md:--project-editor claude`
  - `.claude/skills/forklift-init/SKILL.md:forklift-init`

## Intent
Keep a local Claude Code skill-install target at `.claude/skills/` for forklift skills even though the fork's tracked skills live under `.omp/skills/`.
## Upstream behavior changed
Upstream moved `.claude/` to `.omp/` in 638398b61c and no longer tracks it; the fork keeps the path as a gitignored, locally stamped install target.
## Invariants
- `.claude/` stays gitignored and is not restored as tracked source during a rebase.
- Forklift skills are installed/stamped into `.claude/skills/` (forklift-init, forklift-doctor, forklift-maintain) while canonical skill docs remain under `.omp/skills/`.
- `skill-installer` still maps the Claude Code project editor to `.claude/skills/`.
## Entry points
- .omp/skills/skill-installer/SKILL.md:--project-editor claude
- .claude/skills/forklift-init/SKILL.md:forklift-init
## Conflict notes
Accept upstream's tracked `.claude/` deletion; do not re-add tracked files there, and preserve the local ignored directory plus registry ownership.

### OWP skills
- **Upstream behavior:** Upstream has no OWP-specific skills; generic skill discovery does not provide research, onboarding, owp-developer, installer, or tmux-debug guidance.
- **Invariants:**
  - All five skill directories retain valid SKILL.md frontmatter discoverable from the project .omp/skills tree.
  - probe-provider.ts detects API shape from /models, writes ~/.omp/agent/models.yml, and exits 0/1 with JSON or stderr output.
- **Entry points:**
  - `packages/coding-agent/src/extensibility/skills.ts:loadSkills`
  - `.omp/skills/onboard-provider/probe-provider.ts:main`

## Intent
Ship five agent-facing skills under `.omp/skills/`: grounded web research via Google AI Mode, provider onboarding, owp debugging, cross-editor skill installation, and tmux-based TUI debugging.
## Upstream behavior changed
Upstream ships no OWP-specific skills; its skill loader only discovers generic project/user skills.
## Invariants
- Each skill directory keeps `SKILL.md` with `name`/`description` frontmatter so project skill discovery admits it.
- `google-ai-research` uses Google AI Mode (`udm=50`) and answers from real sources; `onboard-provider` probes `/models` to infer API shape/auth and writes `~/.omp/agent/models.yml`.
- `owp-developer` keeps its `references/` gotcha docs; `skill-installer` auto-detects editor homes; `tmux-debug` drives detached tmux sessions.
## Entry points
- packages/coding-agent/src/extensibility/skills.ts:loadSkills
- .omp/skills/onboard-provider/probe-provider.ts:main
## Conflict notes
Keep the fork's `.omp/skills/*` directories when upstream changes skill discovery; they are runtime-loaded data, not import targets.

### OWP commands
- **Upstream behavior:** Upstream does not ship the fork's fix-issues, release, review-prs or triage command prompts.
- **Invariants:**
  - all four command files stay in .omp/commands
  - issue/PR workflows keep one isolated unit of work per parallel subagent
  - release continues through bun scripts/release.ts with tag and CI handling
  - triage keeps its 7-day default and already-triaged skip
- **Entry points:**
  - `.omp/commands/fix-issues.md:Fix Issues Command`
  - `.omp/commands/release.md:Release`
  - `.omp/commands/review-prs.md:Review PRs`
  - `.omp/commands/triage.md:Triage Command`

## Intent
Provide fork-specific agent workflows for issue fixing, release automation, PR review and triage as repo-local slash commands.
## Upstream behavior changed
Upstream has none of these four workflows, so a rebase can silently drop the fork's command prompts.
## Invariants
- fix-issues and review-prs keep parallel task fan-out with isolated work per issue or PR.
- release delegates to `bun scripts/release.ts $ARGUMENTS` and expects tag, push and CI watch.
- triage defaults to a 7-day window and skips already-triaged issues.
## Entry points
- .omp/commands/fix-issues.md:Fix Issues Command
- .omp/commands/release.md:Release
- .omp/commands/review-prs.md:Review PRs
- .omp/commands/triage.md:Triage Command
## Conflict notes
Keep these fork command prompts; upstream command additions are additive and never justify deleting them.

### OWP spec docs
- **Upstream behavior:** Upstream ships no OpenSpec config or spec tree; all of openspec/ is fork-owned documentation.
- **Invariants:**
  - config.yaml stays schema: spec-driven
  - the eight owned spec.md files remain available as fork contract records
  - archived skill-group-toggle spec stays outside this feature's ownership
- **Entry points:**
  - `openspec/config.yaml:schema`
  - `openspec/specs/ask-mode/spec.md:Ask mode activation via slash command`
  - `openspec/specs/install-binary-command/spec.md:install-binary slash command`

## Intent
Keep OpenSpec requirements describing the fork's contracts (ask/debug modes, dual-mode loader, install-binary, mode cycle, RPC, session-directory event, skill rediscovery) as the spec-of-record for rebase reviews.
## Upstream behavior changed
Upstream has no openspec/ tree; these specs and the spec-driven config are fork-only documentation added alongside the OWP features.
## Invariants
- openspec/config.yaml keeps `schema: spec-driven` and the eight registered spec directories keep their spec.md contracts.
- The archived skill-group-toggle spec stays separate and is not claimed by this feature.
- Spec scenarios keep pinning fork behavior such as atomic ask/debug mode transitions, install-binary build-before-promote and CLI-only session_directory emission.
## Entry points
- openspec/config.yaml:schema
- openspec/specs/ask-mode/spec.md:Ask mode activation via slash command
- openspec/specs/install-binary-command/spec.md:install-binary slash command
## Conflict notes
Docs-only: keep the fork spec files; upstream has no counterpart to merge, so a sync must not delete or overwrite them.

### OWP AI package
- **Upstream behavior:** Upstream deleted or relocated these AI modules into its catalog/schema layout; the fork preserves its own copies and exports.
- **Invariants:**
  - Leaked Kimi section/call marker tokens are held back when partial and become tool calls while visible text stays marker-free.
  - getEnvApiKey and friends stay re-exported from packages/ai/src/index.ts and resolve keys for provider requests.
- **Entry points:**
  - `packages/ai/src/env-api-key.ts:getEnvApiKey`
  - `packages/ai/src/index.ts:env-api-key`
  - `packages/ai/src/utils/tool-call-healing.ts:ToolCallHealer`
  - `packages/ai/src/utils/schema/strict-mode.ts:sanitizeSchemaForStrictMode`
- **Test command:** `bun test packages/ai/test/kimi-tool-call-healing.test.ts`

## Intent
Keep fork-owned AI modules and the OAuth CLI entry upstream deleted or relocated, including Kimi tool-call healing and schema/env-key helpers.
## Upstream behavior changed
Upstream moved compat/schema work into the catalog package and renamed the stream-markup healer; the fork keeps its copies under packages/ai/src/utils.
## Invariants
- Kimi leaked tool-call markers are stripped and promoted to tool calls without dropping structured calls.
- Env API-key helpers remain exported from @oh-my-pi/pi-ai and consumed by providers/auth.
- Fork-only schema normalizers (CCA, Google, strict mode, zod decontamination) stay available in the fork's layout.
## Entry points
- packages/ai/src/env-api-key.ts:getEnvApiKey
- packages/ai/src/index.ts:env-api-key
- packages/ai/src/utils/tool-call-healing.ts:ToolCallHealer
- packages/ai/src/utils/schema/strict-mode.ts:sanitizeSchemaForStrictMode
## Conflict notes
Keep fork-owned files against upstream deletions; in shared index.ts/types.ts/anthropic.ts retain fork exports and flag handling while taking upstream's other updates.

### OWP agent package
- **Upstream behavior:** Upstream append-only-context.ts omits the exampleDialect prefix-fingerprint field and its otel test disables tracing, unlike the fork.
- **Invariants:**
  - The stable-prefix fingerprint includes ex: options.exampleDialect so dialect-dependent tool examples invalidate the cached prefix.
  - Digest-based sync keeps the byte-stable message prefix across in-place rewrites and clears the log on compaction or model change.
  - The otel test leaves trace and context enabled so instrumentation stays observable.
- **Entry points:**
  - `packages/agent/src/append-only-context.ts:AppendOnlyContextManager`
  - `packages/agent/src/append-only-context.ts:StablePrefix`
- **Test command:** `bun test packages/agent/test/otel.test.ts`

## Intent
Keep the fork agent-package deltas that make prompt-cache prefixes dialect-aware and keep OTel instrumentation observable in the agent test suite.
## Upstream behavior changed
Upstream append-only-context.ts has no exampleDialect in its prefix fingerprint and its otel test disables tracing, so dialect-dependent tool examples and span assertions diverge.
## Invariants
- The prefix fingerprint includes ex: options.exampleDialect so a dialect change rebuilds the stable tool prefix.
- Digest-based sync preserves the byte-stable message prefix across in-place rewrites and clears the log on compaction or model change.
- The otel test does not disable trace or context.
## Entry points
- packages/agent/src/append-only-context.ts:AppendOnlyContextManager
- packages/agent/src/append-only-context.ts:StablePrefix
## Conflict notes
Keep exampleDialect and the trace-enabled test on the fork side; upstream newer prefix fields may be adopted only if ported without dropping the dialect fingerprint.

### OWP coding-agent package
- **Upstream behavior:** Upstream deleted or rewrote these modules (native edit engine, reactive TUI, centralized settings, daemon broker), while the fork still runs its own copies with local patches.
- **Invariants:**
  - Fork-kept modules such as config/file-lock.ts, edit/diff.ts, replace.ts, normalize.ts, prompts, render-utils, tui/*, sixel and launch/broker.ts are not dropped by upstream deletions.
  - Tool creation keeps hidden tools explicit-only, checkpoint/rewind auto-pairing and ask-tool UI gating; generated-file guard markers stay strict and resolve results retain sourceToolName/label details.
  - Settings mutations copy on write and prune emptied records; OMP extension roots keep feeding skills, slash commands, rules, prompts and hooks; broker PTY start exports SHELL in env.
- **Entry points:**
  - `packages/coding-agent/src/config/settings.ts:deleteByPath`
  - `packages/coding-agent/src/config/settings-ui.ts:layer`
  - `packages/coding-agent/src/tools/builtin-names.ts:HIDDEN_TOOL_NAMES`
  - `packages/coding-agent/src/tools/auto-generated-guard.ts:detectAutoGeneratedMarker`
  - `packages/coding-agent/src/tools/resolve.ts:runResolveInvocation`
  - `packages/coding-agent/src/tools/checkpoint.ts:CheckpointTool`
  - `packages/coding-agent/src/edit/normalize.ts:getLeadingWhitespace`
  - `packages/coding-agent/src/discovery/omp-plugins.ts:loadTools`
  - `packages/coding-agent/src/launch/broker.ts:startDaemonBrokerFromEnvironment`
  - `packages/coding-agent/scripts/legacy-pi-virtual-module.ts:createLegacyPiVirtualModulePlugin`
- **Test command:** `bun test packages/coding-agent/test/tools/index.test.ts packages/coding-agent/test/edit-mode.test.ts packages/coding-agent/test/plan-mode/approved-plan.test.ts`

## Intent
Hold the fork's pre-rebuild coding-agent modules and local patches that upstream deleted or replaced, keeping the fork's edit, TUI, tool and provider seams operational until migration.
## Upstream behavior changed
Upstream nativized the edit pipeline, rebuilt the TUI as reactive JSX, folded eval/browser elsewhere, centralized settings and replaced the per-scope broker with src/daemon/.
## Invariants
- Keep kept-copy modules (config/file-lock, edit/diff/replace/normalize/notebook, prompts, tools/render-utils, tui/*, sixel, broker) instead of taking upstream deletions; broker PTY start still exports SHELL in env.
- Tool registration keeps hidden tools explicit-only, checkpoint/rewind pairing, ask tool UI gating; auto-generated guard uses strict header markers; resolve invocations report sourceToolName/label and requeue on apply failure.
- Settings writes are copy-on-write and deleteByPath prunes empty parent records; omp extension roots still feed skill/slash/rule/prompt/hook discovery.
## Entry points
- packages/coding-agent/src/config/settings.ts:deleteByPath
- packages/coding-agent/src/tools/builtin-names.ts:HIDDEN_TOOL_NAMES
- packages/coding-agent/src/tools/resolve.ts:runResolveInvocation
- packages/coding-agent/src/launch/broker.ts:startDaemonBrokerFromEnvironment
## Conflict notes
Port unrelated upstream fixes into the fork's copies; do not accept upstream's file deletions or wholesale TUI/edit/broker rewrites, and preserve the listed local patches at their seams.

### Tool command transport (bash commands)
The upstream command transport adopted on top of the fork's own host-command seam: discoverable tools mount as commands a bash run resolves by leading word. The fork's stack is upstream's modules plus the wiring the fork needed — the engine seam (Shell host-command seam feature), specialToolCommands presented over the fork's xd:// devices rather than upstream's standalone resolve/reject/propose tools, and tools.commands (default on) so the transport is the fork's default, with `false` restoring top-level presentation.
- **Upstream behavior:** Upstream mounts tools as bash commands with standalone resolution tools and does not share state with the fork's xd:// device transport.
- **Invariants:**
  - tools.commands is default-on, requires bash, and can be disabled to expose every tool top-level.
  - Shell-owned names are never mounted; each dispatch is permission-checked and logged in the run's toolCommands details.
  - resolve/reject/propose dispatch through xd:// devices rather than standalone tools.
- **Entry points:**
  - `packages/coding-agent/src/tools/settings.ts:cfgToolsCommands`
  - `packages/coding-agent/src/tools/index.ts:createTools`
  - `packages/coding-agent/src/exec/tool-command-host.ts:createToolCommandHandler`
  - `packages/coding-agent/src/tools/resolve.ts:specialToolCommands`
- **Test command:** `bun test packages/coding-agent/test/tools/tool-command-transport.test.ts packages/coding-agent/test/tools/index.test.ts`

## Intent
Mount discoverable tools as bash commands (the fork's default transport) while retaining the fork's `xd://` device dispatch for resolve/reject/propose.
## Upstream behavior changed
Upstream adopted the command transport with standalone resolve/reject/propose tools; the fork keeps device-backed special commands, a default-on `tools.commands`, and shared state between command and `xd://` transports.
## Invariants
- `tools.commands` defaults true; mounts only when bash is available, and `false` restores top-level tool presentation.
- Reserved/shell-builtin names (`read`, `cat`, `grep`) never mount; dispatch goes through session permissions and records ToolCommandDispatch per run.
- Special commands dispatch to `xd://resolve|reject|propose`; generated RPC wire files stay in sync with `modes/rpc/wire/state.ts`.
## Entry points
- packages/coding-agent/src/tools/settings.ts:cfgToolsCommands
- packages/coding-agent/src/tools/index.ts:createTools
- packages/coding-agent/src/exec/tool-command-host.ts:createToolCommandHandler
- packages/coding-agent/src/tools/resolve.ts:specialToolCommands
## Conflict notes
Take upstream transport improvements but keep device-backed special commands, the default-on setting, dispatch logging, and generated wire files.

### OWP xd:// transport (xdev.ts)
Tool mounting and dispatch through `write xd://<tool>` — the fork's default transport. Upstream replaced it with a bash command transport (Tool command transport, above); both now live in the fork, xdev as the default and the command transport opt-in per session. The device layer consumes the shared tool-command state rather than keeping a second copy: XdevState aliases ToolCommandState, the resolve/list layer delegates to it, and createXdevState delegates to createToolCommandState.
- **Upstream behavior:** Upstream replaced xd:// device dispatch with bash command transport and deleted xdev.ts; the fork keeps both transports over one shared tool-command state.
- **Invariants:**
  - XdevState is ToolCommandState and createXdevState/resolve/list delegate to tool-commands rather than duplicating state.
  - write xd://<tool> dispatches validated JSON args and strips the xd:// prefix in dispatch and executable resolution.
  - Approval uses the mounted tool's tier with a device-name policyKey; malformed payloads fail closed.
  - Both transports default on; each discoverable tool mounts once and is reachable through either spelling.
- **Entry points:**
  - `packages/coding-agent/src/tools/xdev.ts:resolveMountedXdevExecutable`
  - `packages/coding-agent/src/tools/xdev.ts:dispatchXdevTool`
  - `packages/coding-agent/src/internal-urls/xd-protocol.ts:XdProtocolHandler`
  - `packages/coding-agent/src/extensibility/extensions/wrapper.ts:ExtensionToolWrapper`
  - `packages/coding-agent/src/tools/context.ts:ToolContextStore`
- **Test command:** `bun test packages/coding-agent/test/write-xdev-dispatch.test.ts`

## Intent
Mount discoverable tools under `xd://` URLs driven through read/write as the fork's default transport, sharing one canonical tool state with the upstream bash command transport.
## Upstream behavior changed
Upstream deleted xdev.ts in favor of bash command transport; the fork keeps both, with xd:// on by default and the command transport toggleable per session.
## Invariants
- `XdevState` aliases `ToolCommandState`; `createXdevState` delegates to `createToolCommandState` and resolve/list delegate to tool-commands, so no second state exists.
- `write xd://<tool>` validates JSON args with `validateAgentToolArguments`, streams through write's incremental decoding, and strips the `xd://` prefix in both dispatch and executable resolution.
- Device writes take the mounted tool's approval tier with `policyKey` = device name; malformed payloads fail closed to exec.
- `read xd://` lists devices, `read xd://<tool>` shows docs + schema; the write renderer draws nothing until the path is known not to be xd://.
## Entry points
- packages/coding-agent/src/tools/index.ts:createXdevState
- packages/coding-agent/src/tools/xdev.ts:dispatchXdevTool
- packages/coding-agent/src/internal-urls/xd-protocol.ts:XdProtocolHandler
## Conflict notes
When upstream changes the command transport, keep the shared-state delegation, prefix stripping and device-scoped approval policyKey; keep xdev.ts when upstream's deletion conflicts.

### OWP natives package
- **Upstream behavior:** Upstream embeds hashed zstd frames with no tar.gz archive field and regenerates index.d.ts from its own native surface.
- **Invariants:**
  - Embedded addon manifest stays null on disk and keeps the tar.gz archive descriptor for compiled builds.
  - Generated index.d.ts describes the fork's pi_* native build, not upstream's wider surface.
  - Windows staging stays gated to win32 node_modules non-compiled installs and release identity matches package.json.
- **Entry points:**
  - `packages/natives/native/embedded-addon.js:EmbeddedAddonArchive`
  - `packages/natives/native/embedded-addon.js:embeddedAddon`
  - `packages/natives/native/index.d.ts:AudioCapture`
  - `packages/natives/native/index.d.ts:executeShell`
- **Test command:** `bun test packages/natives/test/windows-staging.test.ts`

## Intent
Preserve the fork's native-addon contract: embedded archive manifest, generated bindings and Windows staging/version-stamp regression coverage for update-time contention and stale binaries.
## Upstream behavior changed
Upstream's embedded manifest uses per-addon zstd frames with a hash and no `archive` field; the fork keeps `EmbeddedAddonArchive` with `tar.gz`, its own generated `index.d.ts`, and a rewritten staging/sentinel test.
## Invariants
- `embeddedAddon` is null on disk; the manifest keeps `archive.format: "tar.gz"` for compiled builds.
- `index.d.ts` matches the fork's pi_* native build rather than upstream's regenerated surface.
- Windows staging is limited to win32 node_modules non-compiled installs, staged paths come first, and the release stamp must match package.json.
## Entry points
- packages/natives/native/embedded-addon.js:EmbeddedAddonArchive
- packages/natives/native/embedded-addon.js:embeddedAddon
- packages/natives/native/index.d.ts:AudioCapture
- packages/natives/native/index.d.ts:executeShell
## Conflict notes
Keep the fork's archive typedef, index.d.ts copy and rewritten sentinel checks; upstream's hash-only manifest must not overwrite them.

### OWP stats package
- **Upstream behavior:** Upstream currently carries the same stats code as the fork at the owned paths; the fork's earlier bucketMs change has converged.
- **Invariants:**
  - Fork-session duplicate backfill stays idempotent and keeps lowest-id rows.
  - Ingest ordering keeps parent sessions before their forks.
  - Model series use 24-hour buckets and forked tool calls are not double-counted.
- **Entry points:**
  - `packages/stats/src/db.ts:initDb`
  - `packages/stats/src/db.ts:backfillForkDuplicates`
  - `packages/stats/src/db.ts:getModelTimeSeries`
  - `packages/stats/src/aggregator.ts:orderForIngest`
- **Test command:** `bun test packages/stats/test/tool-stats.test.ts packages/stats/test/db-cost.test.ts`

## Intent
Register the stats package as fork-owned and protect its ingest/cost behavior, especially forked-session deduplication and daily model series.
## Upstream behavior changed
Current upstream source matches the fork at these paths: the earlier fork removal of caller-supplied `bucketMs` from model series has converged, so there is no live delta in these two files.
## Invariants
- `backfillForkDuplicates` remains an idempotent, transaction-marked one-shot keyed by `FORK_DEDUPE_KEY`, keeping the lowest-id row per `(entry_id, timestamp)` in messages and user_messages.
- `orderForIngest` keeps parent-before-fork creation order within recency tiers so copied entries stay attributed to the first writer.
- `getModelTimeSeries` and `getModelPerformanceSeries` bucket by 86400000 ms; tool stats do not double-count entries copied into forked sessions.
## Entry points
- packages/stats/src/db.ts:initDb
- packages/stats/src/db.ts:backfillForkDuplicates
- packages/stats/src/db.ts:getModelTimeSeries
- packages/stats/src/aggregator.ts:orderForIngest
## Conflict notes
When upstream and fork hunks match, take upstream; if upstream reintroduces bucketMs or removes fork dedupe, keep the fork behavior and treat a red protecting test as feature loss.

### OWP TUI package
- **Upstream behavior:** Upstream rebuilt packages/tui as a reactive JSX surface and deleted the pre-rebuild modules and tests the fork still owns.
- **Invariants:**
  - Settings layer badges use 4 reserved columns only when a layer is present, with [O]/[P]/[G] rendered and [D] blank.
  - Autocomplete providers expose optional trySyncInlineReplace; extension metadata keeps author/repo/tags/group and renders them in the inspector.
  - Mode status segment prefers Ask, then Debug, then Plan; fileHyperlink emits OSC 8; native width setters are optional-chained.
- **Entry points:**
  - `packages/tui/src/components/settings-list.ts:SettingsList`
  - `packages/tui/src/autocomplete.ts:trySyncInlineReplace`
  - `packages/tui/src/status-line/segments.ts:modeSegment`
  - `packages/tui/src/utils.ts:fileHyperlink`
- **Test command:** `bun test packages/tui/test/keys.test.ts packages/tui/test/status-line-loop.test.ts`

## Intent
Keep the pre-rebuild `packages/tui` surface (upstream rebuilt it as reactive JSX and deleted these files in 7784896434) with the fork grafts its features depend on.
## Upstream behavior changed
Upstream deleted these pre-rebuild TUI modules and tests; the fork retained them and added settings layer badges, extension grouping metadata, provider labels, hyperlink helpers, and Ask/Debug status modes.
## Invariants
- `settings-list` renders `[O]/[P]/[G]/[D]` badges via `SettingLayerBadge`/`defaultLayerBadge`/`updateLayer`, reserving 4 columns only when any layer is set.
- `autocomplete.ts:trySyncInlineReplace` stays an optional provider hook called after single-character inserts; `inspector-panel`/`types.ts` keep `author`, `repo`, `tags`, `group` metadata.
- `utils.ts:fileHyperlink` emits OSC 8, native Hangul width setters are optional-chained, mode segment shows Ask then Debug before Plan, and web-search labels include `serpapi`/`google-ai`.
## Entry points
- packages/tui/src/components/settings-list.ts:SettingsList
- packages/tui/src/autocomplete.ts:trySyncInlineReplace
- packages/tui/src/status-line/segments.ts:modeSegment
- packages/tui/src/utils.ts:fileHyperlink
## Conflict notes
Take the fork's pre-rebuild TUI files over upstream deletions; keep the grafts even when upstream adds equivalents on the rebuilt JSX surface.

### OWP utils package
- **Upstream behavior:** Upstream has no umbrella utils registration; the fork's utils changes are tracked by their individual features.
- **Invariants:**
  - owned_paths remains empty
  - no behavior, tests or entry points are attached to this registry bucket

## Intent
Keep the registry umbrella entry that marks the utils package as fork-managed while it owns no paths; concrete utils fixes live under their specific features.
## Upstream behavior changed
Upstream has no such umbrella entry; this bucket must not claim upstream-owned utils files during a rebase.
## Invariants
- `owned_paths` stays empty so doctor does not claim upstream-owned utils files.
- No behavior is attached here: no protecting tests, entry points or test command.
- Specific utils changes stay registered with their owning features (e.g. restore-hint helper, deleted-module stubs).
## Entry points
- none; this feature owns no source paths
## Conflict notes
Never move utils paths into this bucket to resolve a conflict; update the specific owning feature instead.

### OWP catalog package
- **Upstream behavior:** Upstream regenerates rules.json/models.json from its own ruleset with an unbounded haiku budget rule and tests that can touch the shared model cache.
- **Invariants:**
  - haiku thinking-mode budget applies only before revision 4.7; newer Haiku resolves anthropic-adaptive
  - generated rules.json and models.json stay in sync with the KDL rules
  - catalog discovery tests use temp cacheDbPath and yolo-auto keeps flat-rate cost with supportsStore false
- **Entry points:**
  - `packages/catalog/src/compat/rules/classes/anthropic.kdl:class "anthropic"`
  - `packages/catalog/test/build.test.ts:buildModel`
- **Test command:** `bun test packages/catalog/test/build.test.ts`

## Intent
Hold the fork's generated catalog artifacts and test adjustments that keep model classification, thinking-mode resolution and provider discovery stable across upstream catalog regenerations.
## Upstream behavior changed
Upstream's unbounded haiku `thinking-mode "budget"` rule ties with the adaptive rule on 4.7+ Haiku, and its discovery tests share the real model cache instead of isolated temp caches.
## Invariants
- The haiku budget rule stays bounded to `revision "<4.7"` so 4.7+ Haiku resolves `anthropic-adaptive` without AmbiguousOverlapError discarding a provider's model slice.
- Generated rules.json and models.json stay regenerated from the KDL rules whenever a rule changes.
- Catalog discovery tests keep temp `cacheDbPath` isolation; yolo-auto rows keep flat-rate zero cost and `supportsStore: false`.
## Entry points
- 'packages/catalog/src/compat/rules/classes/anthropic.kdl:class "anthropic"'
- packages/catalog/test/build.test.ts:buildModel
## Conflict notes
Keep the bounded haiku rule and isolated-cache tests; take upstream catalog regenerations only after re-running the catalog tests and regenerating the JSON artifacts.

### OWP Rust crates
Fork-owned Rust: the pi_* crate layout (upstream renamed to omp_*), the shell-reserved-command-name bridge added for the tool-command transport, and the vendored brush-core visibility widening that bridge required.
- **Upstream behavior:** Upstream renamed the crates to omp_* and replaced vendored brush-core, so the fork's reserved-name/host-command bridge has no upstream path to merge into.
- **Invariants:**
  - Reserved names are built from engine tables and stay sorted and deduplicated.
  - HostCommands starts empty, propagates through Clone and configures copy-on-write; napi exposes the reserved-name list.
- **Entry points:**
  - `crates/pi-shell/src/lib.rs:reserved_command_names`
  - `crates/pi-natives/src/shell.rs:shell_reserved_command_names`
  - `crates/vendor/brush-core/src/host_commands.rs:HostCommands`
- **Test command:** `cargo test -p omp-shell --test shell_names`

## Intent
Keep the fork's pi_* crate tree and the brush-core/pi-shell seam that resolves tool commands to in-process host handlers instead of PATH binaries.
## Upstream behavior changed
Upstream renamed the crates to omp_* and replaced vendored brush-core; the fork keeps the pre-rename paths where the reserved-name bridge lives.
## Invariants
- reserved_command_names() derives from brush-core keywords, builtin registries and self-run shells, sorted and deduplicated.
- HostCommands is default-empty and copy-on-write, and pi-natives exports shell_reserved_command_names across napi.
- Names the engine owns stay reserved even when a tool shares them; unreserved names remain mountable.
## Entry points
- crates/pi-shell/src/lib.rs:reserved_command_names
- crates/pi-natives/src/shell.rs:shell_reserved_command_names
- crates/vendor/brush-core/src/host_commands.rs:HostCommands
## Conflict notes
Keep the fork's pi_* tree and visibility widenings over upstream's omp_* rename; port upstream engine changes into the vendored copy instead of deleting these paths.

### Shell host-command seam (tool commands)
The engine capability the bash command transport needs: a tool command resolves in-process to a host handler instead of a PATH binary. brush-core carries a HostCommands table on the shell (name to handler, Default-empty, copy-on-write on configure); pi-shell registers each name as one shared builtin reading that table; pi-natives exports the request/result across napi. The fork needed this because the vendored brush-core build exposes no embedder side channel — a builtin registration is only fn pointers — so a per-name handler had nowhere to live. Upstream implements the same seam on its own bash engine (crates/shell/src/commands.rs, driven by a native-ref protocol at 1<<62); the fork's brush-core build has no such protocol, so the handler rides the shell's own table instead — the same tool-command contract, reached through a mechanism the fork's engine supports.
- **Upstream behavior:** Upstream implements the tool-command seam on its own bash engine through a native-ref protocol at 1<<62, which the fork vendored brush-core build does not support.
- **Invariants:**
  - HostCommands is Default-empty and copy-on-write, so an unconfigured shell behaves unchanged and configuring one shell never mutates another.
  - A registered name resolves before PATH lookup and before fork builtins; the handler receives argv without argv[0], cwd and stdin only when asked with a bare "-", and its status and output propagate.
  - The napi ShellCommands bridge awaits handlers with call_async_catch backpressure and turns rejection or errors into exit 1 with stderr, keeping the run alive.
- **Entry points:**
  - `crates/vendor/brush-core/src/host_commands.rs:HostCommands`
  - `crates/pi-shell/src/host.rs:HostCommand`
  - `crates/pi-shell/src/shell.rs:ShellExecuteOptions`
  - `crates/pi-natives/src/shell/commands.rs:ShellCommands`

## Intent
Give the fork brush-core shell a host-command table so a tool command resolves in-process to a JS handler instead of a PATH binary or builtin.
## Upstream behavior changed
Upstream implements the same contract on its own bash engine via a native-ref protocol at 1<<62; the vendored brush-core build has no such protocol and upstream deleted the pre-rename pi-shell paths.
## Invariants
- HostCommands is Default-empty and copy-on-write: an unconfigured shell is unchanged and configuring one shell never mutates another.
- Registered names resolve before PATH and before fork builtins; argv excludes argv[0], cwd and gated stdin reach the handler, and exit status/stdout/stderr propagate.
- napi request/result cross as ShellCommands with call_async_catch backpressure; rejected handlers become exit 1 with stderr.
## Entry points
- crates/vendor/brush-core/src/host_commands.rs:HostCommands
- crates/pi-shell/src/host.rs:HostCommand
- crates/pi-shell/src/shell.rs:ShellExecuteOptions
- crates/pi-natives/src/shell/commands.rs:ShellCommands
## Conflict notes
Keep the brush-core table and pre-rename pi-shell tree as acknowledged upstream deletions; do not transplant upstream native-ref protocol into this engine.

### OWP scripts
- **Upstream behavior:** Upstream prints raw benchmark model ids and documents the legacy ¶PATH edit section marker; the fork normalizes p-anthropic ids and documents @PATH.
- **Invariants:**
  - shortModel rewrites a leading p-anthropic/ to anthropic/ before taking the final path segment and dropping :nitro.
  - The session-stats README keeps ss_edit_sections documented with @PATH separators.
  - Both files remain path-invoked analysis tooling rather than importable library modules.
- **Entry points:**
  - `scripts/eval-bench-runs.ts:shortModel`
  - `scripts/session-stats/README.md:ss_edit_sections`

## Intent
Keep ad-hoc fork analysis tooling usable with the fork's model identifiers and current edit separator when summarizing benchmark runs and session statistics.
## Upstream behavior changed
Upstream's bench summarizer prints raw model ids and its README documents the old `¶PATH` edit section marker.
## Invariants
- shortModel normalizes a leading `p-anthropic/` to `anthropic/` before splitting and stripping `:nitro` so prefixed and unprefixed models aggregate together.
- session-stats README documents `@PATH` sections and ss_edit_sections columns; other separator behavior, formats and flags stay upstream's.
- Both are run by path (mise task/CI), not imported, so import-liveness and unit-test coverage are not applicable.
## Entry points
- scripts/eval-bench-runs.ts:shortModel
- scripts/session-stats/README.md:ss_edit_sections
## Conflict notes
Keep the fork's model-prefix normalization and `@PATH` documentation on merge; upstream-only changes to formats, sorting or stats tables may be taken as long as these two lines survive.

### OWP Python RPC
The fork's robomp subset: upstream renamed omp-rpc to robomp long ago, so the fork keeps a trimmed copy of upstream's robomp tree (56 upstream-identical files) plus its own refreshed web bundle assets
- **Upstream behavior:** Upstream renamed omp-rpc to robomp and removed the old tree; the fork keeps its own trimmed robomp module and refreshed web bundle.
- **Invariants:**
  - Local issue index mirrors issues/PRs via webhooks plus periodic reconcile and parses GitHub-style search qualifiers.
  - PR reviews remain COMMENT-only with SQLite-staged inline comments; reviews never approve or merge.
  - Web cards prefer live events over stale issue rows and keep the committed status-contract fixture current.
- **Entry points:**
  - `python/robomp/src/issue_index.py:parse_search_query`
  - `python/robomp/src/issue_index.py:ingest_webhook_payload`
  - `python/robomp/web/src/work-items.ts:buildWorkItems`
  - `python/robomp/tests/test_status_contract.py:test_status_contract`

## Intent
Keep the fork's trimmed robomp RPC/dashboard subset (issue triage, PR review, release tracking, web UI) alive after upstream renamed and deleted its old RPC tree.
## Upstream behavior changed
Upstream renamed `omp-rpc` to robomp and later removed most of it; the fork deliberately keeps a 56-file subset plus refreshed web bundle assets, prompts and tests, and sync must not restore or delete around it.
## Invariants
- `issue_index` stays a local FTS5 mirror fed by webhooks and periodic `IssueIndexSync`; `parse_search_query` keeps GitHub-style qualifiers.
- PR review is COMMENT-only (never approve/merge) with SQLite-staged inline comments and a read-only isolated worktree.
- Web work items dedupe live/inflight rows, hide terminal issues unless still live, and keep the status-contract fixture in sync.
## Entry points
- python/robomp/src/issue_index.py:parse_search_query
- python/robomp/src/issue_index.py:ingest_webhook_payload
- python/robomp/web/src/work-items.ts:buildWorkItems
- python/robomp/tests/test_status_contract.py:test_status_contract
## Conflict notes
Do not take upstream deletions of the retained subset; merge upstream robomp fixes into these files but keep fork prompts, static bundle assets and the status-contract fixture.

### OWP documentation
- **Upstream behavior:** Upstream has none of these fork-specific session prompts, postmortems and design notes, and regenerates its docs index from its own docs tree.
- **Invariants:**
  - All 12 fork doc paths remain present and reachable through the `omp://` docs index.
  - bundleDist keeps embedding docs into dist/docs-index.generated.txt and resets it after packaging.
  - Ask/debug session docs keep RFC-2119 keyword and XML-tag framing; maintenance and mode-registry docs keep their rebase/deferral rationale.
- **Entry points:**
  - `docs/maintaining-owp-fork.md:Philosophy`
  - `docs/mode-registry-future-architecture.md:Mode Registry — Future Architecture (Deferred)`
  - `packages/coding-agent/src/internal-urls/docs-index.ts:getDocFilenames`
  - `packages/coding-agent/scripts/bundle-dist.ts:bundleDist`

## Intent
Keep fork-owned docs recording session prompt templates, bug postmortems, rebase strategy, deferred design decisions, runtime internals and web-native feasibility for future maintainers.
## Upstream behavior changed
Upstream ships a different docs tree with none of these files, and its docs index is regenerated from `docs/` at build time; a rebase can otherwise overwrite or drop them.
## Invariants
- The 12 fork doc paths stay present and reachable over `omp://` via docs-index.ts (disk in dev, `dist/docs-index.generated.txt` in packaged builds).
- `bundleDist` keeps embedding docs and resets the generated embed afterward; ask/debug session docs keep their RFC-2119 and XML-tag framing.
- `maintaining-owp-fork.md` keeps the "owp = omp + feature stack" rebase contract; the mode-registry doc keeps the deferral rationale.
## Entry points
- docs/maintaining-owp-fork.md:Philosophy
- docs/mode-registry-future-architecture.md:Mode Registry — Future Architecture (Deferred)
- packages/coding-agent/src/internal-urls/docs-index.ts:getDocFilenames
- packages/coding-agent/scripts/bundle-dist.ts:bundleDist
## Conflict notes
Keep fork docs whenever upstream's docs tree conflicts; adopt upstream embedding format changes in docs-index.ts/bundleDist but never let regeneration delete the fork docs.

### OWP GitHub config
- **Upstream behavior:** No fork behavior change: upstream .github/ configuration is taken verbatim at each sync.
- **Invariants:**
  - The feature owns no paths, so no .github/ file is restored by a rebase.
  - Keep the empty entry rather than inventing fork-owned GitHub config.

## Intent
Placeholder kept from the original fork feature list; it owns no paths and has no behavioral delta for a rebase to restore.
## Upstream behavior changed
None: upstream `.github/` workflows and templates are taken as-is on every sync.
## Invariants
- `owned_paths` stays empty; no `.github/` file is fork-owned by this feature.
- No protecting tests or entry points: rebase tooling must not treat this entry as code-owning.
## Entry points
None — the entry has no owned paths or wiring.
## Conflict notes
On `.github/` conflicts take upstream; this feature contributes no fork side to keep.

### OWP root config and assets
- **Upstream behavior:** Upstream's Dockerfile comments still reference Dockerfile.robomp; the fork removes those references while the rest of the listed configs match upstream.
- **Invariants:**
  - Workspace catalog pins and release scripts stay aligned with the fork's packaging pipeline.
  - Dockerfile has no Dockerfile.robomp reference and keeps the pi-base stage.
  - Root TypeScript, Cargo, rust and bun test configs remain valid for the fork's file set.
- **Entry points:**
  - `package.json:workspaces.catalog`
  - `Dockerfile:pi-base`
  - `Cargo.toml:workspace.members`
  - `bunfig.toml:test.pathIgnorePatterns`

## Intent
Register root workspace/build configuration as fork-owned so upstream config churn cannot silently change the fork's pinned toolchain, package layout, or container build.
## Upstream behavior changed
The only live fork delta is in `Dockerfile`: comments no longer reference the removed `Dockerfile.robomp`; the other listed root configs currently match upstream.
## Invariants
- `package.json` keeps the workspace catalog pins and release scripts (including `ci:release:build-binaries`) used by the fork's packaging pipeline.
- `Dockerfile` comments do not point at `Dockerfile.robomp`; the pi-base stage remains the fork's runtime base.
- tsconfig references, `Cargo.toml` explicit workspace members, rust toolchain/format config, and `bunfig.toml` test path exclusions stay usable with the fork's trimmed tree.
## Entry points
- package.json:workspaces.catalog
- Dockerfile:pi-base
- Cargo.toml:workspace.members
- bunfig.toml:test.pathIgnorePatterns
## Conflict notes
Keep the fork's Dockerfile comment cleanup; review upstream root-config changes against the fork's trimmed tree before accepting, and never restore references to removed upstream-only files.

### Command dispatch composition
Upstream satellite command arrays spread into the registry; fork deltas stay inline (last-wins) for add-provider/refresh-models/drop/agent/ask
- **Upstream behavior:** Upstream spreads satellite command arrays into the registry without the fork's inline mode-command deltas, plan subcommands, or approval-dispatch forwarding.
- **Invariants:**
  - Satellite arrays are spread first and fork inline commands win last-wins, with upstream debug filtered out.
  - /plan run|list|load dispatch through parseSubcommand and complete saved plan names from listSavedPlans.
  - Approval dispatch forwards finalPlanFilePath, resolve/plan_approval apply calls handlePlanApproval, and ask_followup_question.selectedMode calls handleSwitchModeTool.
- **Entry points:**
  - `packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY`
  - `packages/coding-agent/src/slash-commands/builtin-modes.ts:BUILTIN_MODE_SLASH_COMMANDS`
  - `packages/coding-agent/src/modes/controllers/event-controller.ts:EventController`
  - `packages/tui/src/overlays/extensions/extension-list.ts:ExtensionList`

## Intent
Compose slash commands from upstream satellite arrays plus inline fork deltas so mode-attachment and plan commands stay last-wins.
## Upstream behavior changed
Upstream only spreads satellite arrays into `BUILTIN_SLASH_COMMAND_REGISTRY`; it lacks the fork's inline `add-provider`/`refresh-models`/`drop`/`agent`/`ask` commands and `/plan run|list|load` subcommands.
## Invariants
- `builtin-registry.ts` spreads satellite arrays first, then inline fork commands (upstream `debug` filtered out); `builtin-modes.ts` dispatches `/plan run|list|load` via `parseSubcommand` with saved-plan autocomplete from `listSavedPlans`.
- `event-controller.ts` forwards `finalPlanFilePath` on approval, dispatches `resolve`→`plan_approval` apply results, and routes `ask_followup_question.selectedMode` to `handleSwitchModeTool`.
- `extension-list.ts` keeps grouping axes (`dir/tag/repo/author`) plus injected `isProviderEnabled`/`onGroupToggle` wiring.
## Entry points
- packages/coding-agent/src/slash-commands/builtin-registry.ts:BUILTIN_SLASH_COMMAND_REGISTRY
- packages/coding-agent/src/slash-commands/builtin-modes.ts:BUILTIN_MODE_SLASH_COMMANDS
- packages/coding-agent/src/modes/controllers/event-controller.ts:EventController
- packages/tui/src/overlays/extensions/extension-list.ts:ExtensionList
## Conflict notes
Keep the fork's inline command definitions over duplicate upstream satellite entries, and preserve `finalPlanFilePath` forwarding in approval dispatch.

### Forklift harness
Project registry and install lock consumed by the forklift sync harness; registry.yaml is rewritten by forklift render. The doctor/init/maintain skills are the agent-facing entry points installed by forklift install
- **Upstream behavior:** Upstream has no forklift registry, doctor checks or rendered sync skills to preserve fork ownership across rebases.
- **Invariants:**
  - registry.yaml remains authoritative and AGENT.md's generated block comes from forklift render
  - harness.lock and expected_fork_commit_count reflect the last verified rebuild/rebase
  - doctor gates stay in force: checks 1-4 and 8 before sync, 5-6 before rebaselining
  - installed init, doctor, sync and maintain skills/commands remain available
- **Entry points:**
  - `.forklift/registry.yaml:features`
  - `.forklift/registry.yaml:harness`
  - `.forklift/harness.lock:generatedAt`
  - `AGENT.md:GENERATED:FORKLIFT_START`
  - `.omp/commands/forklift.md:Forklift: maintain this fork`
  - `.omp/skills/forklift-doctor/SKILL.md:forklift-doctor`
  - `.omp/skills/sync-upstream/SKILL.md:Sync Upstream (owp ← omp)`

## Intent
Track the forklift-managed harness: registry, lock and rendered agent-facing skills/commands that make sync, audit and rebase decisions reproducible.
## Upstream behavior changed
Upstream has no forklift registration/render/doctor harness, so a rebase can silently drop fork-owned paths and features without these checks.
## Invariants
- .forklift/registry.yaml stays the source of truth; AGENT.md's GENERATED block is regenerated by `forklift render`, not hand-edited.
- Installed skills and commands remain the agent entry points for init, doctor, sync and maintain.
## Entry points
- .forklift/registry.yaml:features
- .forklift/harness.lock:generatedAt
- AGENT.md:GENERATED:FORKLIFT_START
- .omp/commands/forklift.md:Forklift: maintain this fork
- .omp/skills/forklift-doctor/SKILL.md:forklift-doctor
## Conflict notes
Keep the fork's registry and rendered artifacts; take upstream code changes but never let a rebase overwrite these with upstream copies.

### OWP fork test suite
The fork's own test suite under packages/coding-agent/test - upstream's test directory was removed on purpose, these are the fork's replacements and additions
- **Upstream behavior:** Upstream removed its coding-agent test directory, leaving the fork's test tree as the only coverage for its modes, discovery, search and settings behavior.
- **Invariants:**
  - fork test files survive sync and are not replaced by upstream's deleted test tree
  - settings provenance precedence and project-layer clearing stay asserted
  - createTools roster assertions keep switch_mode available
- **Entry points:**
  - `packages/coding-agent/test/settings-provenance.test.ts:settings provenance & layering`
  - `packages/coding-agent/test/tools/index.test.ts:createTools`
- **Test command:** `bun test packages/coding-agent/test/settings-provenance.test.ts packages/coding-agent/test/tools/index.test.ts`

## Intent
Keep the fork's replacement test tree under packages/coding-agent/test because upstream deliberately removed its test directory and the fork's behaviors need their own contract tests.
## Upstream behavior changed
Upstream deleted packages/coding-agent/test (ec38f61298), so these files are fork replacements/additions rather than stale copies that a sync can overwrite.
## Invariants
- The fork test files stay present across sync; an upstream-restored test tree must not displace them.
- settings-provenance.test.ts keeps pinning override > project > global > default precedence and project-layer clearing.
- tools/index.test.ts keeps asserting createTools' roster including the always-available switch_mode tool.
- Ask/debug/plan mode, provider discovery, web-search engine and session-directory-event tests keep exercising fork wiring.
## Entry points
- packages/coding-agent/test/settings-provenance.test.ts:settings provenance & layering
- packages/coding-agent/test/tools/index.test.ts:createTools
## Conflict notes
Keep fork tests and drop upstream-restored colliding test files; port upstream test fixes into the fork files instead of replacing them.

### OWP robomp web bundle
The robomp web bundle the fork keeps and refreshes - upstream's robomp app is otherwise absent from the fork
- **Upstream behavior:** Upstream has no robomp web bundle in this tree; the fork keeps and refreshes its own hashed static assets.
- **Invariants:**
  - index.html keeps the hashed asset URLs and the robomp-config script node with the __ROBOMP_CONFIG__ placeholder.
  - The bundled JS reads that node for replay config and the inline bootstrap reads/writes the omp-robomp-theme storage key.
- **Entry points:**
  - `python/robomp/src/static/index.html:robomp-config`
  - `python/robomp/src/static/index.html:omp-robomp-theme`
  - `python/robomp/src/static/assets/index-BCntletT.js:robomp-config`

## Intent
Keep the built robomp SPA assets the fork serves and refreshes; upstream's robomp app is otherwise absent from the fork.
## Upstream behavior changed
Upstream has no corresponding static bundle in this tree; the fork's hashed JS/CSS and index.html are served by path, not imported.
## Invariants
- index.html references the exact hashed assets index-BCntletT.js and style-B9LxyhOi.css.
- The robomp-config node and __ROBOMP_CONFIG__ sentinel remain for server-side injection; theme bootstrap reads omp-robomp-theme.
## Entry points
- python/robomp/src/static/index.html:robomp-config
- python/robomp/src/static/index.html:omp-robomp-theme
- python/robomp/src/static/assets/index-BCntletT.js:robomp-config
## Conflict notes
Keep the fork's static assets and index.html on rebase; upstream has nothing to merge here, so deletion of these paths is feature loss.

## Owned Symbols in Shared Files

When a conflict occurs in a file shared with upstream, the Feature Stack tells you "prefer ours"
but doesn't tell you *which lines are ours*. This section lists the exact symbols each feature
owns inside shared files.

### agent-session.ts (packages/coding-agent/src/session/agent-session.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| storage | — | Fork graft (auto-derived from live diff) |
| finalPlanFilePath | — | Fork graft (auto-derived from live diff) |
| sessionLike | — | Fork graft (auto-derived from live diff) |

### builtin-registry.ts (packages/coding-agent/src/slash-commands/builtin-registry.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| agent | — | Fork command def (/agent) in inline registry block |
| drop | — | Fork command def (/drop) in inline registry block |
| ask | — | Fork command def (/ask) in inline registry block |

### build-binary.ts (packages/coding-agent/scripts/build-binary.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| owpPath | — | Fork graft (auto-derived from live diff) |
| fs | — | Fork graft (auto-derived from live diff) |
| ompPath | — | Fork graft (auto-derived from live diff) |

### event-controller.ts (packages/coding-agent/src/modes/controllers/event-controller.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| approval | — | Fork graft (auto-derived from live diff) |
| details | — | Fork graft (auto-derived from live diff) |
| planDetails | — | Fork graft (auto-derived from live diff) |

### index.ts (packages/coding-agent/src/web/search/index.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| captchaBehavior | — | Fork graft (auto-derived from live diff) |
| configuredBehavior | — | Fork graft (auto-derived from live diff) |
| captchaTimeout | — | Fork graft (auto-derived from live diff) |
| configuredTimeout | — | Fork graft (auto-derived from live diff) |

### google.ts (packages/coding-agent/src/web/search/providers/google.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| signal | — | Fork graft (auto-derived from live diff) |

### helpers.ts (packages/coding-agent/src/discovery/helpers.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| rawMeta | — | Fork graft (auto-derived from live diff) |
| author | — | Fork graft (auto-derived from live diff) |
| repo | — | Fork graft (auto-derived from live diff) |
| tags | — | Fork graft (auto-derived from live diff) |
| group | — | Fork graft (auto-derived from live diff) |

### settings-list.ts (packages/tui/src/components/settings-list.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| defaultLayerBadge | — | Fork graft (auto-derived from live diff) |
| item | — | Fork graft (auto-derived from live diff) |
| hasAnyLayer | — | Fork graft (auto-derived from live diff) |
| badgeWidth | — | Fork graft (auto-derived from live diff) |
| badge | — | Fork graft (auto-derived from live diff) |
| layer | — | Fork graft (auto-derived from live diff) |
| valueMaxWidth | — | Fork graft (auto-derived from live diff) |

### extension-list.ts (packages/tui/src/overlays/extensions/extension-list.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| order | — | Fork graft (auto-derived from live diff) |
| nextIdx | — | Fork graft (auto-derived from live diff) |
| item | — | Fork graft (auto-derived from live diff) |
| getListItemSearchText | — | Fork graft (auto-derived from live diff) |
| startIdx | — | Fork graft (auto-derived from live diff) |
| endIdx | — | Fork graft (auto-derived from live diff) |
| rowWidth | — | Fork graft (auto-derived from live diff) |
| listItem | — | Fork graft (auto-derived from live diff) |

### settings-selector.ts (packages/tui/src/overlays/settings-selector.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| selected | — | Fork graft (auto-derived from live diff) |
| def | — | Fork graft (auto-derived from live diff) |

### segments.ts (packages/tui/src/status-line/segments.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| ask | — | Fork graft (auto-derived from live diff) |
| content | — | Fork graft (auto-derived from live diff) |
| debug | — | Fork graft (auto-derived from live diff) |
| pauseSuffix | — | Fork graft (auto-derived from live diff) |

### utils.ts (packages/tui/src/utils.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| fileHyperlink | — | Fork graft (auto-derived from live diff) |
| tryResolveInternalUrlSync | — | Fork graft (auto-derived from live diff) |

### settings-ui.ts (packages/coding-agent/src/config/settings-ui.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| layer | — | Fork graft (auto-derived from live diff) |

### settings.ts (packages/coding-agent/src/config/settings.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| deleteByPath | — | Fork graft (auto-derived from live diff) |
| current | — | Fork graft (auto-derived from live diff) |
| i | — | Fork graft (auto-derived from live diff) |
| next | — | Fork graft (auto-derived from live diff) |
| segments | — | Fork graft (auto-derived from live diff) |
| scope | — | Fork graft (auto-derived from live diff) |
| prev | — | Fork graft (auto-derived from live diff) |
| hook | — | Fork graft (auto-derived from live diff) |

### omp-plugins.ts (packages/coding-agent/src/discovery/omp-plugins.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| roots | — | Fork graft (auto-derived from live diff) |

### blackbox.ts (packages/coding-agent/src/edit/blackbox.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| createEditBlackboxRecorder | — | Fork graft (black-box edit recorder shared by churn tests) |

### index.ts (packages/coding-agent/src/edit/index.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| openArgStream | — | Fork graft (description streaming reused by upstream EditTool) |

### normalize.ts (packages/coding-agent/src/edit/normalize.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| countLeadingWhitespace | — | Fork graft (auto-derived from live diff) |
| count | — | Fork graft (auto-derived from live diff) |
| i | — | Fork graft (auto-derived from live diff) |
| char | — | Fork graft (auto-derived from live diff) |
| getLeadingWhitespace | — | Fork graft (auto-derived from live diff) |
| isNonEmptyLine | — | Fork graft (auto-derived from live diff) |
| minIndent | — | Fork graft (auto-derived from live diff) |
| lines | — | Fork graft (auto-derived from live diff) |

### input-controller.ts (packages/coding-agent/src/modes/controllers/input-controller.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| app.mode.cycle | — | Fork graft (auto-derived from live diff) |

### auto-generated-guard.ts (packages/coding-agent/src/tools/auto-generated-guard.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| CHECK_BYTE_COUNT | — | Fork graft (auto-derived from live diff) |
| HEADER_LINE_LIMIT | — | Fork graft (auto-derived from live diff) |
| KNOWN_GENERATOR_PATTERN | — | Fork graft (auto-derived from live diff) |
| AUTO_GENERATED_HEADER_MARKERS | — | Fork graft (auto-derived from live diff) |
| COMMENT_STYLES_BY_EXTENSION | — | Fork graft (auto-derived from live diff) |
| COMMENT_STYLES_BY_BASENAME | — | Fork graft (auto-derived from live diff) |
| AUTO_GENERATED_FILENAME_PATTERNS | — | Fork graft (auto-derived from live diff) |
| stripBom | — | Fork graft (auto-derived from live diff) |

### builtin-names.ts (packages/coding-agent/src/tools/builtin-names.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| HIDDEN_TOOL_NAMES | — | Fork graft (auto-derived from live diff) |

### checkpoint.ts (packages/coding-agent/src/tools/checkpoint.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| askBlock | — | Fork graft (auto-derived from live diff) |

### resolve.ts (packages/coding-agent/src/tools/resolve.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| runResolveInvocation | — | Fork graft (auto-derived from live diff) |

### eval-bench-runs.ts (scripts/eval-bench-runs.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| cleaned | — | Fork graft (auto-derived from live diff) |
| segs | — | Fork graft (auto-derived from live diff) |

### db.ts (packages/stats/src/db.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| rows | — | Fork graft (auto-derived from live diff) |

### approved-plan.ts (packages/coding-agent/src/plan-mode/approved-plan.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| resolvePlanLikePath | — | Fork graft (auto-derived from live diff) |
| normalized | — | Fork graft (auto-derived from live diff) |
| renameApprovedPlanFile | — | Fork graft (auto-derived from live diff) |
| resolveOptions | — | Fork graft (auto-derived from live diff) |
| resolvedSource | — | Fork graft (auto-derived from live diff) |
| resolvedDestination | — | Fork graft (auto-derived from live diff) |
| destinationStat | — | Fork graft (auto-derived from live diff) |

### interactive-mode.ts (packages/coding-agent/src/modes/interactive-mode.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| loadedFrom | — | Fork graft (auto-derived from live diff) |
| targetPlanPath | — | Fork graft (auto-derived from live diff) |
| ctx | — | Fork graft (auto-derived from live diff) |
| plans | — | Fork graft (auto-derived from live diff) |
| items | — | Fork graft (auto-derived from live diff) |
| choice | — | Fork graft (auto-derived from live diff) |
| resolved | — | Fork graft (auto-derived from live diff) |
| preserveContext | — | Fork graft (auto-derived from live diff) |

### types.ts (packages/coding-agent/src/web/search/types.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| SEARCH_PROVIDER_LABELS | — | Fork graft (auto-derived from live diff) |

### auth-broker-config.ts (packages/coding-agent/src/session/auth-broker-config.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| getAuthBrokerTokenFilePath | — | Fork graft (auto-derived from live diff) |
| discoverAuthStorage | — | Fork graft (auto-derived from live diff) |
| discoverAuthStorageWithConfig | — | Fork graft (auto-derived from live diff) |
| storage | — | Fork graft (auto-derived from live diff) |

### state-manager.ts (packages/coding-agent/src/modes/components/extensions/state-manager.ts)

| Feature | Symbol | Location | Description |
|---------|--------|----------|-------------|
| createExtensionSettingsAdapter | — | Fork graft (auto-derived from live diff) |
| skillMeta | — | Fork graft (auto-derived from live diff) |
| author | — | Fork graft (auto-derived from live diff) |
| repo | — | Fork graft (auto-derived from live diff) |
| tags | — | Fork graft (auto-derived from live diff) |
| group | — | Fork graft (auto-derived from live diff) |
| isDisabled | — | Fork graft (auto-derived from live diff) |
| isShadowed | — | Fork graft (auto-derived from live diff) |

## Upstream Divergences (take upstream)

These omp files exist but owp intentionally doesn't override them. Always take upstream:

- `packages/*/CHANGELOG.md` — Upstream owns release notes; owp never modifies changelog files.
- `crates/pi-edit/grammars/mimo.ts` — Fork-only pre-repair duplicate of the live mimo mode (packages/coding-agent/src/edit/modes/mimo.ts); its imports never resolved from the crate dir and nothing referenced it. Deleted 2026-10-01 — native pi-edit owns grammars/*.lark.
- `crates/natives/src/summary.rs` — Upstream's renamed bridge path exists in the rebased tree; the fork also keeps its pi-natives port.
- `bun.lock` — Lockfile is authoritative upstream; run bun install if deps differ.
- `Cargo.lock` — Rust lockfile tracks upstream's Cargo.toml changes.
- `MODULE.bazel.lock` — Generated Bazel lockfile; regenerate after merges.
- `packages/natives/native/index.js` — Built native artifact; regenerated via mise exec -- bun --cwd=packages/natives run build.
- `crates/brush-core-vendored/` — Vendored upstream Rust crate.
- `crates/brush-builtins-vendored/` — Vendored upstream Rust crate.
- `packages/react-edit-benchmark/` — Upstream benchmark tooling.
- `packages/typescript-edit-benchmark/` — Upstream benchmark tooling.
- `packages/omp-extension-swarm/` — Upstream extension package.
- `packages/omp-stats/` — Upstream stats dashboard package.
- `packages/git-tool/` — Upstream git tooling package.
- `.turbo/` — Generated Turbo cache artifacts; should not be tracked.
- `Dockerfile.robomp` — Fork removes upstream robomp Docker builder.
- `Dockerfile.robomp.dockerignore` — Fork removes upstream robomp Docker builder context.
- `packages/hashline/` — Upstream nativized hashline into crates/pi-edit (18.2.x) and dropped the JS package; the fork adopted the native engine and retired its JS pipeline (2026-09-21).

> **WARNING:** The divergence list exists because these files are considered upstream-owned. If you add an owp feature that modifies one of these files, the feature will be silently lost on the next sync (the decision tree will "prefer upstream"). You must either:
> 1. Move the feature out of these files, or
> 2. Add the file to the Feature Stack registry and change the divergence list entry to note the dual ownership.

## Obsoleted Fixes

These commits were previously part of the fork but became empty during rebase because upstream independently applied the same fix (or made it unnecessary). They are tracked here so forklift sync can suppress false-positive dropped-commit warnings.

### Compiled-binary boot fixes (bytecode ESM + addon archive extraction)

| Pre-rebase hash | Description | Upstream obsoleted in |
|-----------------|-------------|-----------------------|
| `64c020a8185329f64ea9610ab9a37c89c6187662` | retain ESM semantics in compiled bytecode | `020ed9fdc1f3e997f5175c3748a82482893e8d59` |
| `64c020a8185329f64ea9610ab9a37c89c6187662` | extract embedded native addon from tar.gz archive | `cc258b1757` |

## Intentional Removals (deleted vs upstream)

These upstream paths are intentionally absent from owp. `forklift sync --verify` fails if any other upstream file goes missing.

- `.omp/commands/sync-upstream.md` — the fork's sync command was renamed to .omp/commands/forklift-sync.md so the harness command family is uniform (/forklift-*); the forklift install writes the new stub and removes the old one
- `packages/coding-agent/src/edit/apply-patch/` — JS apply-patch module retired - native crates/pi-edit/src/modes/apply_patch.rs adopted (Phase B, 1ef85e092c)
- `packages/coding-agent/src/edit/modes/apply-patch.lark` — JS apply-patch grammar retired with the JS apply-patch executor - the native grammar owns parsing
- `packages/coding-agent/src/edit/sloppy.lark` — JS sloppy grammar retired with the JS sloppy executor - native modes/sloppy adopted
- `packages/coding-agent/src/edit/sloppy.md` — JS sloppy executor documentation retired with the JS sloppy executor
- `packages/coding-agent/src/edit/sloppy.test.ts` — JS sloppy executor tests retired with the JS sloppy executor - native sloppy mode is covered by crates/pi-edit tests
- `python/robomp/` — Upstream's robomp tree (134 files) is not shipped as-is. The fork keeps 59 files under python/robomp/ - 56 upstream-identical copies plus its own refreshed web bundle assets - registered under the feature OWP Python RPC, and drops the other 78 upstream paths on purpose: the Python service, the GitHub backend and the web app sources, which would otherwise be restored by the next sync. The pattern covers the whole directory, so it also matches the 59 kept files; the rebuild applies a removal pattern only to the paths the fork actually deleted, so the kept subset survives.
- `packages/hashline/` — JS hashline retired — upstream native engine (crates/pi-edit) adopted
- `packages/coding-agent/src/hashline/` — legacy ¶-era hashline module — superseded by native engine
- `packages/coding-agent/src/edit/hashline/` — JS hashline executor retired — native engine adopted
- `packages/coding-agent/src/edit/modes/patch.ts` — JS patch executor retired — native crates/pi-edit/src/modes/patch.rs adopted (Phase B, 1ef85e092c)
- `packages/coding-agent/src/edit/modes/apply-patch.ts` — JS apply-patch executor retired — native crates/pi-edit/src/modes/apply_patch.rs adopted (Phase B, 1ef85e092c)
- `packages/tui/src/overlays/extensions/extension-list.ts.bak` — stale fork backup copy of extension-list.ts; the live overlay is upstream-owned under packages/tui/
- `packages/coding-agent/src/edit/sloppy.ts` — JS sloppy executor retired — native modes/sloppy adopted
- `packages/coding-agent/src/edit/streaming.ts` — JS streaming preview retired — native EditSession.openArgStream adopted
- `packages/coding-agent/src/edit/renderer.ts` — fork renderer retired — EditToolDetails from pi-tui/tools/edit
- `packages/coding-agent/src/edit/result.ts` — fork result plumbing retired with JS executors
- `packages/coding-agent/src/edit/snapshot-details.ts` — fork snapshot-details retired with JS executors
- `packages/coding-agent/src/edit/file-read-cache.ts` — superseded by native EditStore snapshots for anchor recovery
- `packages/coding-agent/src/edit/edit-clipboard.ts` — superseded by native EditStore clipboard registers
- `packages/coding-agent/src/edit/file-snapshot-store.ts` — superseded by native EditStore snapshot store
- `packages/coding-agent/test/auth-broker-migrate.test.ts` — fork stubs resolveAuthBrokerConfig to null (no auth-broker) — broker-migration tests cannot pass by design
- `packages/coding-agent/test/auth-broker-snapshot-cache.test.ts` — fork stubs resolveAuthBrokerConfig to null — broker snapshot-cache tests cannot pass by design
- `packages/coding-agent/test/auth-gateway-account-pool.test.ts` — fork does not ship the auth gateway broker
- `packages/coding-agent/test/issue-8096-broker-unreachable-startup.test.ts` — broker-unreachable startup paths are unreachable with the fork's null broker config; describeAuthBrokerStartupError is retained defensively
- `packages/coding-agent/test/core/block-replace.test.ts` — JS hashline block-op tests retired — native block ops covered by crates/pi-edit tests + read-edit suite
- `packages/coding-agent/test/edit-streaming-preview.test.ts` — JS streaming preview tests retired — native openArgStream covered by streaming-edit-abort.test.ts
- `packages/coding-agent/test/` — chore(owp): remove upstream-only components
- `packages/utils/test/` — chore(owp): remove upstream-only components
- `Dockerfile.robomp*` — chore(owp): remove upstream-only components
- `Dockerfile.dockerignore` — chore(owp): remove upstream-only components
- `packages/agent/test/compaction-error-status.test.ts` — chore(owp): remove upstream-only components
- `packages/agent/test/compaction-telemetry.test.ts` — chore(owp): remove upstream-only components
- `packages/agent/test/compaction-thinking-level.test.ts` — chore(owp): remove upstream-only components
- `packages/agent/test/yield.test.ts` — chore(owp): remove upstream-only components
- `packages/hashline/README.md` — chore(owp): remove upstream-only components
- `packages/hashline/tsconfig.publish.json` — chore(owp): remove upstream-only components
- `packages/hashline/bench/recovery-session-chain.ts` — chore(owp): remove upstream-only components
- `packages/hashline/test/format-v2.test.ts` — chore(owp): remove upstream-only components
- `packages/hashline/test/recovery-session-chain.test.ts` — chore(owp): remove upstream-only components
- `packages/hashline/test/snapshots.test.ts` — chore(owp): remove upstream-only components
- `packages/coding-agent/examples/sdk/12-redis-sessions.ts` — chore(owp): remove upstream-only components
- `packages/coding-agent/examples/sdk/13-sql-sessions.ts` — chore(owp): remove upstream-only components
- `packages/catalog/test/google-vertex-discovery.test.ts` — chore(owp): remove upstream-only components
- `packages/catalog/test/wafer.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/emoji-autocomplete.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/hyperlink.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/raw-sse-pretty.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/settings-list-theme.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/shimmer.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/status-line-cache-hit.test.ts` — chore(owp): remove upstream-only components
- `packages/tui/test/task-nested-live-render.test.ts` — chore(owp): remove upstream-only components
- `.omp/skills/sync-upstream/SKILL.md.template` — legacy harness template — replaced by the forklift-rendered SKILL.md (45d420a076)
- `.omp/skills/sync-upstream/feature-registry.yaml` — legacy feature registry — superseded by .forklift/registry.yaml (45d420a076)
- `.omp/skills/sync-upstream/footprint-baseline.json` — legacy footprint baseline — superseded by .forklift/footprint-baseline.json (45d420a076)
- `.omp/skills/sync-upstream/generate-skill-md.ts` — legacy SKILL.md generator — superseded by `forklift render` (45d420a076)
- `.omp/skills/sync-upstream/sync.ts` — legacy sync runner — superseded by `forklift sync` (45d420a076)
- `.omp/skills/reorganize-history/SKILL.md` — reorganize-history skill — lifted into `forklift reorg` (45d420a076)
- `.omp/skills/reorganize-history/organize.ts` — reorganize-history script — lifted into `forklift reorg` (45d420a076)
- `.omp/commands/reorganize-fork.md` — legacy slash command for the retired reorganize-history skill (45d420a076)
- `packages/coding-agent/src/tools/doc-topics.ts` — adopted with the tool command transport, then dropped: the fork has no consumer for it. Its purpose is inlining help:// doc topics when `read` is not active, which belongs to an upstream integration the fork has not taken - registering a module nothing imports would only earn it protection it cannot justify. Delete it again if a later adoption brings it back.
- `scripts/ci-release-build-binaries.test.ts` — Fork-only test retiring with the fork's compile knobs — it pinned transformersVersion, the bytecode-disabled child-process contract (docs/bugs/bytecode-childprocess-binding.md) and fork-specific Windows build aliases. Upstream deleted its repo script tests wholesale (6dd7ddf5fe); the fork adopted that removal instead of porting the test, and privatized resolveCrossBuild in packages/coding-agent/scripts/build-binary.ts as upstream did. No fork divergence remains; the production script scripts/ci-release-build-binaries.ts still ships and is exercised through ci:release:build-binaries.
- `packages/tui/src/app-keybindings.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/chat/tool-execution.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/components/settings-list.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/overlays/extensions/extension-dashboard.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/overlays/extensions/extension-list.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/overlays/extensions/inspector-panel.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/overlays/settings-selector.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/status-line/component.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/status-line/segments.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/status-line/types.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/terminal.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/tools/bash.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/tools/edit.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/src/tools/index.ts` — pre-rebuild TUI port retired when the fork adopted upstream's rebuilt TUI; upstream replacement exists and no live consumer remained
- `packages/tui/test/hook-input-timeout.test.ts` — obsolete pre-rebuild test retired with its component; upstream covers timeout/submit behavior
- `packages/tui/test/status-line-path.test.ts` — obsolete pre-rebuild test retired with its component; upstream status-line tests cover the behavior
- `packages/coding-agent/src/modes/components/diff.ts` — dead pre-rebuild component; upstream replacement exists in the rebuilt UI
- `packages/coding-agent/src/modes/components/pause-screen.ts` — dead pre-rebuild component; upstream replacement exists in the rebuilt UI
- `packages/coding-agent/src/modes/components/status-line-segment-editor.ts` — dead pre-rebuild component; upstream replacement exists in the rebuilt UI
- `packages/coding-agent/src/tui/width-aware-text.ts` — dead coding-agent copy; the live WidthAwareText implementation is upstream's in packages/tui

## Escalation Format

When escalating, output exactly:

```
ESCALATE
file: <path>
reason: <one sentence: what upstream changed and which owp feature it affects>
upstream: <brief description of upstream's version>
ours: <brief description of owp's version>
question: adapt our feature to upstream's change, or drop the upstream change?
```

## Sync Options

`forklift sync` supports additional flags beyond the basic rebase:

| Flag | Behavior |
|------|----------|
| `--push` | Push origin/main after successful rebase |
| `--dry-run` | Preview-only: shows what would happen without modifying `main` |
| `--continue` | Resume a previously started rebase (run checks, push) |
| `--verify` | Run post-rebase verification suite (conflict markers, symbols, typecheck) |
| `--rebaseline` | After the rebase: record the fork's commit count, re-render the generated artifacts and land them as one atomic commit (the bookkeeping an agent used to do by hand) |
| `--rebaseline-only` | Converge the commit count and the generated artifacts on their own — never fetches, never rebases |
| `--tag` | Create lightweight tags for pre-sync and post-sync commits as remote backups (pushed with `--follow-tags` when `--push` is also set) |

## After Resolution

Once all conflicts are resolved:

- **Verify no conflict markers remain:**
  ```bash
  git grep -n '<<<<<<<'
  ```

- **Run the type check (not just lint):**
  ```bash
  bun check
  ```
  This catches structural breakage (truncated objects, orphaned references) that lint misses. Ignore pre-existing errors in dependency directories or upstream-owned files.

- **Run the full verification suite — this is the check that matters:**
  ```bash
  forklift sync --verify
  ```
  It gates on exit code and covers, in order: conflict markers, symbol health,
  commit survival, protecting tests (feature behavioral contracts), **feature
  coverage** (every behavioral feature names a `protecting_tests` entry),
  **import liveness** (every owned source has at least one importer), footprint,
  type check, and the deletion audit.

  Import liveness is the check that catches a feature whose files are present and
  registered but whose wiring was dropped: nothing imports it, so its own file
  still greps fine while the capability is dead.

- **Verify owp-owned symbols survive:** prefer `forklift sync --verify`'s
  symbol-health step over ad-hoc greps; the § Owned Symbols table is partly
  auto-derived and its entries are local variable names, so a hand grep against it
  proves nothing about a feature's reachability.

- **Verify no commits were silently dropped:**
  ```bash
  git rev-list --count upstream/main..main
  ```
  Compare against `expected_fork_commit_count` in the registry. Treat a moved
  number as a *symptom only*: it names no feature. When it moves, use the
  per-feature coverage and liveness results to find which capability actually
  stopped running.

- **Reconcile lock files:** if any owp commit adds a dependency not in upstream's `bun.lock`, run `bun install` and commit the updated `bun.lock` separately.
- **Rebuild native addon** (always rebuild after a version bump, not just when `packages/natives/` or `crates/` changed):
  ```bash
  mise exec -- bun --cwd=packages/natives run build
  ```
  **Why always rebuild on version bump:** `Cargo.toml` / `package.json` bumps change the `__piNativesV{major}_{minor}_{patch}` sentinel that `loader-state.js` expects. A stale `.node` embeds the old sentinel and the compiled binary dies with `does not expose the ... version sentinel`. Verify: `strings packages/natives/native/pi_natives.*.node | grep "__piNativesV"` must equal the current `package.json#version` sentinel.
  Native build dependencies (e.g. `zig`) are declared in `mise.toml`. Run `mise install` first if a tool is missing.
- **Verify models.yml schema:** start owp and check for `Schema error` in output. If `src/config/model-registry.ts` changed `ProviderDiscoverySchema`, verify `~/.omp/agent/models.yml` uses valid `discovery.type` values.
- **Rebuild and reinstall owp binary:** `/install-binary`

- **Update docs/maintaining-owp-fork.md § Last Sync Point.**

- **Push:**
  ```bash
  git push origin main --force-with-lease
  ```
  If the push fails with `remote: fatal: did not receive expected object <sha>`,
  see § Push Failure: Fork-Network Missing Objects below.

## Pre-Rebase Registry Validation

`forklift sync` validates every file touched by fork commits against the registry *before* starting the rebase. If any file is unregistered (not in features or divergences), the script aborts:

```
ERROR: Unregistered file in fork commit <sha>: <path>
  This file is not in the registry's § features or § divergences.
  Add it to the registry, then regenerate SKILL.md and re-run.
```

This prevents silent loss of features on the next sync.

## Post-Rebase Automated Verification

Run `forklift sync --verify` after a completed rebase to run the full verification suite:

| Check | Method | Fail behavior |
|-------|--------|---------------|
| Conflict markers | `git grep -n '<<<<<<<' -- 'packages/**/*.ts' 'packages/**/*.tsx' 'packages/**/*.js' 'packages/**/*.mjs' 'crates/**/*.rs'` | Hard fail |
| Symbol health | `grep` each owp-owned symbol from § Owned Symbols | Report PASS/MISSING |
| Commit survival | `git rev-list --count upstream/main..main` | Report expected vs actual |
| Protecting tests | `bun test <protecting_tests>` per registered file | Hard fail |
| Feature coverage | every behavioral feature declares `protecting_tests` | Hard fail |
| Import liveness | owned sources resolved against parsed import specifiers | Hard fail |
| Type check | `bun check` | Report pass/fail |
| Native sentinel | `strings … packages/natives/native/pi_natives.*.node \| grep "PI_NATIVES_VERSION_STAMP:"` | Report version match/mismatch |

Output is a structured JSON block plus human-readable summary.

## Push Failure: Fork-Network Missing Objects

**Symptom:**
```
remote: fatal: did not receive expected object 2a0da9f7653a83fa51b38b36436aea2eb3dc7fe8
error: remote unpack failed: index-pack failed
```

**Root cause:** GitHub fork networks share an object database between the parent repo
and the fork. During push negotiation,
the fork advertises objects it can see through the alternate as `have`, so the client
builds a thin pack with deltas against those bases. But when `receive-pack` runs
server-side it looks up the bases in the *fork's own* object DB (which doesn't see
through the alternate during writes) and finds them missing → unpack failure.

Typically triggered after the parent repo is repacked, force-pushed, or GC'd in a way
that orphans objects from the fork's view but leaves stale `have` advertisements.

**Fix:** push each missing object as a temporary ref on origin, forcing the fork to
copy it into its own object database. Loop until the target push succeeds, then delete
the temp refs.

```bash
for i in $(seq 1 15); do
  out=$(git push origin main --force-with-lease 2>&1)
  missing=$(echo "$out" | grep -oE 'expected object [0-9a-f]{40}' | awk '{print $3}' | head -1)
  [ -z "$missing" ] && { echo "$out" | tail -3; break; }
  echo "Pinning missing object: $missing"
  git fetch upstream "$missing" 2>&1 | tail -1
  git push origin "$missing:refs/heads/_owns_${missing:0:8}" 2>&1 | tail -1
done

# Cleanup
refs=$(git ls-remote origin '_owns_*' | awk '{print $2}' | sed 's|refs/heads/||')
[ -n "$refs" ] && git push origin --delete $refs
```

Each iteration unblocks one delta base. Three to five iterations is typical for a
multi-week sync gap; sometimes only one. The temporary `_owns_<sha8>` branches are
harmless if forgotten but should be deleted when the push completes.

## Rollback

If the rebase introduces regressions, `forklift sync` records the pre-sync HEAD in `~/.omp/sync-state.json` before touching git.

**Automatic revert (recommended):**
```bash
forklift sync --revert
```
This resets `fork/main` to the exact pre-sync commit without touching the reflog.
It only works if the last sync was not yet marked `completed`; completed syncs must be reverted manually to avoid accidentally discarding upstream changes.

**Check sync history:**
```bash
forklift sync --status
```
Shows the last sync attempt, pre-sync HEAD, upstream base, and last 5 log entries from `~/.omp/sync-log.jsonl`.

**Manual fallback:**
```bash
git rebase --abort          # during rebase
git reset --hard ORIG_HEAD  # after a bad rebase completed (if you didn't push)
git push origin main --force-with-lease
```

The append-only log at `~/.omp/sync-log.jsonl` records every attempt, so you can correlate regression patterns with specific upstream bases.
