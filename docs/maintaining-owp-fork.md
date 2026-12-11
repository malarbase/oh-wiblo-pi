# Maintaining oh-wiblo-pi (owp): Living Rebase Fork of oh-my-pi (omp)

This document describes the fork maintenance strategy for **oh-wiblo-pi** as a permanent rebase fork of **oh-my-pi**. It complements `docs/porting-from-pi-mono.md` (which governs omp's relationship with pi-mono) by defining owp's relationship with omp.

## Philosophy

**owp = omp + feature stack.** The fork's `main` branch is a linear sequence of feature commits stacked on top of `upstream/main` (omp's main). Every omp update is pulled via rebase, with LLM agents handling trivial conflicts and escalating semantic changes.

The goal: use all your features, always on the latest omp, with minimal maintenance friction.

---

## Branch Structure

```
upstream/main (omp)      ─────────────────► (17 commits/day, ~528/month)
                                           ▲
fork/main (owp)          upstream/main
                         + [identity]
                         + [ask/debug]
                         + [skill grouping]
                         + [future...]       ◄── PR targets here
                                            ▲
feature branch           upstream/main
                         + [new feature]     ◄── rebase against upstream, PR to fork/main
```

**Key rule:** `fork/main` is always `upstream/main` + a linear stack of squashed feature commits. No merge commits. Each feature is one clean commit.

---

## Last Sync Point

**Upstream base:** `0b5c27ab24` (`upstream/main`, 2026-10-22)
**Date:** 2026-10-22 (rebase onto upstream/main)
**omp commits since:** 0 - the fork sits on upstream's tip
To generate patches for your next sync:
```bash
git format-patch 0b5c27ab24719c86a5986b95ee55f4e75bc1aaa0..upstream/main
```

Update this section after each successful rebase.

---

## Fork Features (Curated Stack)

> fork/main is a linear stack of fork commits on top of `upstream/main`. The table below is **generated** from git history by `forklift render` — do not edit it by hand; run the command instead.

<!-- GENERATED:fork-commits:start -->
Total: 132 fork commits on top of `upstream/main..main`.

| Commit | Feature | Owned Files | Status |
|--------|---------|------------|--------|
| `811b659738` | owp: Settings layering (project/global scope + revert) | `packages/coding-agent/src/config/settings-defs.ts`, `packages/coding-agent/src/config/settings-ui.ts`, `packages/coding-agent/src/config/settings.ts`, `packages/tui/src/overlays/settings-selector.ts` | code |
| `13658efc08` | owp: Identity | `README.md` | docs only |
| `f7cbdfa516` | owp: Ask mode | `packages/coding-agent/src/modes/ask-mode/ask-mode-guard.ts`, `packages/coding-agent/src/modes/ask-mode/bash-readonly.ts`, `packages/coding-agent/src/modes/ask-mode/readonly-tools.ts`, `packages/coding-agent/src/modes/ask-mode/state.ts`, `packages/coding-agent/src/modes/ask-mode/tool-guard.ts`, … (3 more) | code |
| `287dd5379f` | owp: switch_mode tool | `packages/coding-agent/src/prompts/tools/switch-mode.md`, `packages/coding-agent/src/tools/index.ts`, `packages/coding-agent/src/tools/switch-mode.ts` | code |
| `d9f909481d` | owp: Debug mode | `packages/coding-agent/src/modes/debug-mode/log-server.ts`, `packages/coding-agent/src/modes/debug-mode/state.ts`, `packages/coding-agent/src/prompts/system/debug-mode-context.md` | code |
| `c78049cfaf` | owp: Local discovery + two-level scan | `packages/coding-agent/src/discovery/helpers.ts`, `packages/coding-agent/src/discovery/index.ts`, `packages/coding-agent/src/discovery/pi.ts` | code |
| `009dda425c` | owp: Skill grouping | `packages/coding-agent/src/capability/skill.ts`, `packages/coding-agent/src/modes/components/extensions/state-manager.ts`, `packages/tui/src/overlays/extensions/extension-dashboard.ts`, `packages/tui/src/overlays/extensions/extension-list.ts` | code |
| `797236d219` | owp: baseUrl resolution | `packages/coding-agent/src/config/model-registry.ts` | code |
| `2612891745` | owp: Google search provider | `packages/coding-agent/src/config/settings-schema.ts`, `packages/coding-agent/src/web/search/providers/google-ai.ts`, `packages/coding-agent/src/web/search/providers/google.ts` | code |
| `39dfd40319` | owp: SerpAPI search provider | `packages/ai/src/stream.ts`, `packages/coding-agent/src/web/search/provider.ts`, `packages/coding-agent/src/web/search/providers/serpapi.ts`, `packages/coding-agent/src/web/search/types.ts` | code |
| `216e1a45af` | owp: Plan mode /plan load | `packages/coding-agent/src/plan-mode/state.ts` | code |
| `6160d1f42e` | owp: Plan storage project path fix | `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/src/modes/interactive-mode.ts`, `packages/coding-agent/src/plan-mode/approved-plan.ts`, `packages/coding-agent/src/plan-mode/resolve-handler.ts`, `packages/coding-agent/src/plan-mode/storage.ts` | code |
| `9660f81349` | owp: Provider onboarding wizard | `packages/coding-agent/src/modes/components/provider-onboarding-wizard.ts` | code |
| `bf7844b1fa` | owp: Install-binary custom command | `packages/coding-agent/src/extensibility/custom-commands/bundled/install-binary/index.ts` | code |
| `045157ba15` | owp: @mariozechner/* loader aliases | `packages/coding-agent/src/extensibility/custom-commands/loader.ts`, `packages/coding-agent/src/extensibility/extensions/loader.ts` | code |
| `1b193a65b1` | owp: Test filter scope fix | `packages/coding-agent/test/utils/filter-user-extensions.ts` | code |
| `a485508fb6` | owp: Unified agent mode cycle (alt+k) | `packages/coding-agent/src/config/keybindings/app-keybindings.ts`, `packages/coding-agent/src/modes/controllers/input-controller.ts`, `packages/coding-agent/src/modes/types.ts`, `packages/tui/src/app-keybindings.ts`, `packages/tui/src/status-line/component.ts`, … (2 more) | code |
| `9e9e63dc3b` | owp: Session directory event + jiti loader + authHeader fix | `packages/coding-agent/src/sdk.ts`, `packages/coding-agent/src/session/auth-broker-config.ts`, `packages/coding-agent/src/session/prewalk.ts` | code |
| `807ac325a8` | owp: Cache write token tracking + bin/owp switcher | `bin/owp`, `docs/cache-token-tracking.md` | code |
| `40da1dbf1f` | owp: Build dist/owp as primary output | `packages/coding-agent/scripts/build-binary.ts` | code |
| `acb39332a1` | owp: Compiled-binary boot fixes (bytecode ESM + addon archive extraction) | `packages/coding-agent/scripts/compile-binary.ts` | code |
| `b8fd333736` | owp: Fix plan-mode approval UI + omp bin entry + ETXTBSY fix | `packages/coding-agent/package.json`, `packages/coding-agent/test/tools/bash-interceptor.test.ts` | code |
| `37e179a096` | owp: Google search provider + hashline recovery + mode fixes | `.omp/extensions/pi-peon/config.ts`, `.omp/extensions/pi-peon/index.ts`, `.omp/extensions/pi-peon/install.ts`, `.omp/extensions/pi-peon/pack.ts`, `.omp/extensions/pi-peon/package.json`, … (11 more) | code |
| `375293b7b6` | owp: sync-upstream skill and script | `.forklift/registry.yaml`, `.omp/commands/sync-upstream.md`, `.omp/rules/owp-feature-registry.md` | docs only |
| `4b0975afac` | owp: feature-checklist extension | `.omp/extensions/feature-checklist.ts` | code |
| `beadf08bf1` | owp: mise.toml + native rebuild docs | `mise.toml` | code |
| `ec45984498` | owp: Bazel build config (hermetic PATH, crate annotations) | `.bazelrc`, `MODULE.bazel` | code |
| `888f6d64d6` | owp: Add .gitnexus, .claude/, CLAUDE.md to .gitignore | `.gitignore` | code |
| `845b4551a8` | owp: MiMo-Code edit mode | `packages/coding-agent/src/edit/index.ts`, `packages/coding-agent/src/edit/modes/mimo.ts`, `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/utils/edit-mode.ts`, `packages/tui/src/tools/edit.ts` | code |
| `a0d57beaa1` | owp: Archive skill-group-toggle openspec spec | `openspec/specs/skill-group-toggle/spec.md` | docs only |
| `91bd5d4f49` | owp: Work around zlob/zig build failure on macOS 26 | `crates/natives/src/summary.rs` | code |
| `a6e14cf20a` | owp: OWP workspace and plans | `.omp/extensions/ask-mode-guard.ts`, `.omp/extensions/opencode-zen-free-tier.ts`, `.omp/extensions/plan-author/index.ts`, `.omp/extensions/plan-author/lookup.ts`, `.omp/extensions/plan-author/package.json`, … (20 more) | code |
| `a5cf3898dd` | owp: OWP skills | `.omp/skills/google-ai-research/SKILL.md`, `.omp/skills/onboard-provider/SKILL.md`, `.omp/skills/onboard-provider/probe-provider.ts`, `.omp/skills/skill-installer/SKILL.md`, `.omp/skills/tmux-debug/SKILL.md` | code |
| `7ec3185cfd` | owp: OWP spec docs | `openspec/config.yaml`, `openspec/specs/ask-mode/spec.md`, `openspec/specs/debug-mode/spec.md`, `openspec/specs/dual-mode-extension-loader/spec.md`, `openspec/specs/install-binary-command/spec.md`, … (4 more) | docs only |
| `69e157f024` | owp: OWP AI package | `packages/ai/src/cli.ts`, `packages/ai/src/index.ts`, `packages/ai/src/utils/h2-fetch.ts`, `packages/ai/src/utils/schema/normalize-cca.ts`, `packages/ai/src/utils/schema/sanitize-google.ts`, … (4 more) | code |
| `53e6994c01` | owp: OWP agent package | `packages/agent/src/append-only-context.ts`, `packages/agent/test/otel.test.ts` | code |
| `13a028cab7` | owp: OWP coding-agent package | `packages/coding-agent/src/commands/install.ts`, `packages/coding-agent/src/config/file-lock.ts`, `packages/coding-agent/src/config/model-discovery.ts`, `packages/coding-agent/src/config/models-config-schema-bundle.ts`, `packages/coding-agent/src/config/models-config-schema.ts`, … (50 more) | code |
| `6a2789c650` | owp: OWP natives package | `packages/natives/native/embedded-addon.js`, `packages/natives/native/index.d.ts`, `packages/natives/test/windows-staging.test.ts` | code |
| `c1d4e194a6` | owp: OWP TUI package | `packages/coding-agent/src/autocomplete/autocomplete.ts`, `packages/coding-agent/src/extensibility/inventory/types.ts`, `packages/tui/src/components/settings-list.ts`, `packages/tui/src/overlays/extensions/inspector-panel.ts`, `packages/tui/src/symbols.ts`, … (8 more) | code |
| `97c6aa02c9` | owp: OWP catalog package | `packages/catalog/src/compat/rules/classes/anthropic.kdl`, `packages/catalog/test/build.test.ts`, `packages/catalog/test/generated-policies.test.ts`, `packages/catalog/test/yolo-auto-provider.test.ts` | code |
| `8a43deb5e4` | owp: OWP scripts | `scripts/eval-bench-runs.ts` | code |
| `9a767a12e9` | owp: OWP documentation | `docs/ask_session.md`, `docs/bugs/ask-mode-switch-tool-missing.md`, `docs/bugs/bytecode-childprocess-binding.md`, `docs/bugs/debug-mode-lifecycle.md`, `docs/bugs/edit-tool-session-gaps.md`, … (7 more) | docs only |
| `2515800e42` | owp: OWP root config and assets | `Dockerfile` | code |
| `df340d0e02` | owp: Command dispatch composition | `packages/coding-agent/src/slash-commands/builtin-modes.ts` | code |
| `af586c9269` | owp: Forklift harness | `.forklift/README.md`, `.forklift/footprint-baseline.json`, `.forklift/harness.lock`, `.omp/skills/forklift-doctor/SKILL.md`, `.omp/skills/forklift-init/SKILL.md`, … (3 more) | code |
| `04554a875d` | owp: OWP fork test suite | `packages/coding-agent/test/config/schema-introspector.test.ts`, `packages/coding-agent/test/discovery/pi-provider.test.ts`, `packages/coding-agent/test/edit-mode.test.ts`, `packages/coding-agent/test/edit-tool-details.test.ts`, `packages/coding-agent/test/extensions/skill-grouping.test.ts`, … (30 more) | code |
| `66a25a159e` | owp: OWP robomp web bundle | `python/robomp/src/static/assets/index-BCntletT.js`, `python/robomp/src/static/assets/style-B9LxyhOi.css`, `python/robomp/src/static/index.html` | code |
| `5a9994046d` | owp: remove python/robomp/ — The fork carries only a trimmed subset of upstream robomp (59 tracked files); the remaining upstream paths are absent on purpose and would otherwise be restored by the next sync. The subset that IS kept is fork-modified and is registered under features (OWP Python RPC), not here. | `python/robomp/.env.example`, `python/robomp/.gitignore`, `python/robomp/AGENTS.md`, `python/robomp/README.md`, `python/robomp/assets/icon.jpg`, … (73 more) | code |
| `2211097fc6` | owp: remove packages/coding-agent/test/auth-broker-migrate.test.ts — fork stubs resolveAuthBrokerConfig to null (no auth-broker) — broker-migration tests cannot pass by design | `packages/coding-agent/test/auth-broker-migrate.test.ts` | code |
| `3917f37952` | owp: remove packages/coding-agent/test/auth-broker-snapshot-cache.test.ts — fork stubs resolveAuthBrokerConfig to null — broker snapshot-cache tests cannot pass by design | `packages/coding-agent/test/auth-broker-snapshot-cache.test.ts` | code |
| `ab45f32d2f` | owp: remove packages/coding-agent/test/auth-gateway-account-pool.test.ts — fork does not ship the auth gateway broker | `packages/coding-agent/test/auth-gateway-account-pool.test.ts` | code |
| `72d99ee189` | owp: remove packages/coding-agent/test/issue-8096-broker-unreachable-startup.test.ts — broker-unreachable startup paths are unreachable with the fork's null broker config; describeAuthBrokerStartupError is retained defensively | `packages/coding-agent/test/auth-broker-startup-errors.test.ts` | code |
| `30aa517ddd` | owp: remove packages/coding-agent/test/ — chore(owp): remove upstream-only components | `packages/coding-agent/test/auth-broker-import.test.ts`, `packages/coding-agent/test/compaction-prefer-current-model.test.ts`, `packages/coding-agent/test/discovery/builtin-rules-md.test.ts`, `packages/coding-agent/test/eval/console-table.test.ts`, `packages/coding-agent/test/extensibility/custom-commands/review.test.ts`, … (33 more) | code |
| `96a64e53da` | owp: remove packages/utils/test/ — chore(owp): remove upstream-only components | `packages/utils/test/env.test.ts`, `packages/utils/test/format.test.ts`, `packages/utils/test/install-id.test.ts`, `packages/utils/test/sanitize-text.test.ts` | code |
| `74c5f7ff6f` | owp: remove Dockerfile.robomp* — chore(owp): remove upstream-only components | `Dockerfile.robomp`, `Dockerfile.robomp.dockerignore` | code |
| `02b6410cb5` | owp: remove Dockerfile.dockerignore — chore(owp): remove upstream-only components | `Dockerfile.dockerignore` | code |
| `e22f7b78e3` | owp: remove packages/agent/test/compaction-error-status.test.ts — chore(owp): remove upstream-only components | `packages/agent/test/compaction-error-status.test.ts` | code |
| `df0415a711` | owp: remove packages/agent/test/compaction-telemetry.test.ts — chore(owp): remove upstream-only components | `packages/agent/test/compaction-telemetry.test.ts` | code |
| `8eeae047bb` | owp: remove packages/agent/test/compaction-thinking-level.test.ts — chore(owp): remove upstream-only components | `packages/agent/test/compaction-thinking-level.test.ts` | code |
| `83071380d5` | owp: remove packages/coding-agent/examples/sdk/12-redis-sessions.ts — chore(owp): remove upstream-only components | `packages/coding-agent/examples/sdk/12-redis-sessions.ts` | code |
| `47643670f9` | owp: remove packages/coding-agent/examples/sdk/13-sql-sessions.ts — chore(owp): remove upstream-only components | `packages/coding-agent/examples/sdk/13-sql-sessions.ts` | code |
| `4c5cb1dbb8` | owp: remove packages/catalog/test/google-vertex-discovery.test.ts — chore(owp): remove upstream-only components | `packages/catalog/test/google-vertex-discovery.test.ts` | code |
| `1d4ae7271c` | owp: remove packages/catalog/test/wafer.test.ts — chore(owp): remove upstream-only components | `packages/catalog/test/wafer.test.ts` | code |
| `bccc68e496` | fix(coding-agent): repair the runtime seams after the upstream rebuild | `.forklift/registry.yaml`, `mise.toml`, `packages/ai/src/cli.ts`, `packages/ai/src/env-api-key.ts`, `packages/coding-agent/src/config/all-settings.ts`, … (40 more) | code |
| `aff803b8ba` | chore(owp): rebaseline the fork commit count to 73 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `464d758ddd` | chore(owp): register the rebuilt fork's own files and rebase the count | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `4c8170560f` | chore(owp): re-baseline the fork footprint after the rebuild | `.forklift/footprint-baseline.json` | chore |
| `e81b49ec95` | chore(owp): rebaseline the fork commit count to 76 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `40b15ee129` | chore(owp): drop the stale SEARCH_PROVIDER_OPTIONS owned symbol | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `0ad95540e8` | chore(owp): refresh the owned-symbol registry after the rebuild | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `9e1962b4c7` | chore(owp): prune the stats owned symbols and record the new sync point | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `3ddad1551b` | feat(search): make the fork's serpapi and google-ai engines reachable again | `packages/catalog/src/compat/rules.json`, `packages/catalog/src/compat/rules/providers/web.kdl`, `packages/catalog/src/models.json`, `packages/coding-agent/src/web/search/provider.ts` | code |
| `a071e77fd5` | test(vibe): port the two hanging vibe-runtime tests to the current loader | `packages/coding-agent/test/vibe/vibe-runtime.test.ts` | code |
| `b88f4526b1` | chore(owp): sharpen the robomp removals rule and document the toolchain pins | `.forklift/registry.yaml`, `docs/maintaining-owp-fork.md` | chore |
| `cacbe2e799` | chore(owp): rebaseline the fork commit count to 83 | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `f4d5baaaaf` | chore(owp): register the catalog files the fork now owns | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `b798e5f48a` | chore(owp): re-baseline the task executor footprint entry | `.forklift/footprint-baseline.json`, `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `de9976cf9a` | chore(owp): rebaseline the fork commit count to 86 | `.forklift/registry.yaml`, `.omp/skills/forklift-maintain/SKILL.md`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `2a91b8af55` | chore(owp): rebaseline the fork commit count to 87 | `.forklift/registry.yaml`, `.omp/commands/forklift-audit.md`, `.omp/commands/forklift-bootstrap.md`, `.omp/commands/forklift-feature.md`, `.omp/commands/forklift-rebuild.md`, … (4 more) | chore |
| `ddf35d0e06` | chore(owp): rebaseline the fork commit count to 88 | `.forklift/registry.yaml`, `.omp/commands/forklift-audit.md`, `.omp/commands/forklift-bootstrap.md`, `.omp/commands/forklift-feature.md`, `.omp/commands/forklift-rebuild.md`, … (6 more) | chore |
| `edcd1371ec` | feat(search): keep the fork's web engines reachable through the catalog | `packages/coding-agent/src/web/search/types.ts`, `packages/coding-agent/test/web/search/fork-engines.test.ts` | code |
| `a01ac06d46` | chore(owp): rebaseline the fork commit count to 90 | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `0fead78901` | chore(owp): rebaseline the fork commit count to 91 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `16957f1a60` | owp: derive the session mode, and let switch_mode report the outcome | `docs/mode-registry-future-architecture.md`, `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/src/modes/interactive-mode.ts`, `packages/coding-agent/src/modes/mode-state.ts`, `packages/coding-agent/src/prompts/tools/switch-mode.md`, … (10 more) | code |
| `121548a799` | chore(owp): register the derived-mode module and the fork's new test | `.forklift/registry.yaml` | chore |
| `f6dae3a9fe` | chore(owp): render the fork table and move the expected count to 94 | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `1d6f59ae08` | owp: honour plan.enabled when a model asks for plan mode | `packages/coding-agent/src/modes/interactive-mode.ts`, `packages/coding-agent/test/modes/interactive-mode/handle-switch-mode.test.ts` | code |
| `1ef85857be` | chore(owp): render the fork table and move the expected count to 96 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `c26e019750` | owp: match slash-bearing model ids in enabledModels globs, drop dead auth-broker memo | `packages/coding-agent/src/config/model-resolver.ts`, `packages/coding-agent/src/session/auth-broker-config.ts`, `packages/coding-agent/test/model-resolver.test.ts` | code |
| `18700a8d95` | owp: drop forwardBedrockUserAgent orphaned with the pi-native transport | `packages/ai/src/stream.ts` | code |
| `8553ee5038` | docs(owp): register the zro launch path and glob feature, exempt the session-stats README | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/zro-launcher.md` | docs only |
| `d68f6438f3` | feat(owp): add the /restore-sessions snooze sentinel path helper | `packages/utils/src/dirs.ts` | code |
| `28179d75d6` | feat(owp): ship the session-presence extension and its restore-hint startup check | `.omp/extensions/session-presence/index.ts`, `.omp/extensions/session-presence/package.json` | code |
| `a277f9bcc0` | owp: silence the unused type parameter on the path-based setting shim | `packages/coding-agent/src/config/settings.ts` | code |
| `70a4c30427` | feat(owp): rotate the opencode session on a terminal 429 (zen v2) | `.omp/extensions/opencode-zen-free-tier.ts` | code |
| `387f61fcdc` | fix(owp): count every plan-report request role so the retry budget can decrement | `.omp/extensions/plan-report/plan-report.ts` | code |
| `f4a28cabbb` | feat(acp): expose the role model cycle as an ACP config option and carry plan feedback | `packages/coding-agent/src/modes/acp/acp-agent.ts`, `packages/coding-agent/test/acp-agent.test.ts`, `packages/coding-agent/test/acp-event-mapper.test.ts`, `packages/coding-agent/test/acp-lazy-startup.test.ts` | code |
| `f5897d036c` | chore(owp): register the ACP role-cycle feature and restore-hint path helper, re-render the fork table | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `70bf30d890` | chore(owp): rebaseline the fork commit count to 107 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `73e7762544` | owp: adopt upstream's removal of the fork-only ci-release build test | `.forklift/registry.yaml` | docs only |
| `063b66af44` | owp: adopt upstream's summary.rs content under the fork's crate layout | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `crates/natives/src/summary.rs`, `docs/maintaining-owp-fork.md` | code |
| `c3103cb7e6` | owp: acknowledge the broker port instead of migrating to upstream's daemon | `.forklift/registry.yaml`, `docs/maintaining-owp-fork.md` | docs only |
| `5e4537a6f0` | owp: register the ci-release build test removal | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | docs only |
| `765a946868` | owp: register the xd:// transport as an acknowledged port of the pre-command-transport organization | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | docs only |
| `569414b6bf` | chore(owp): rebaseline the fork commit count to 113 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `557efc7318` | owp: add the shellReservedCommandNames native bridge | `crates/pi-natives/src/shell.rs`, `crates/pi-shell/src/lib.rs`, `crates/vendor/brush-core/src/keywords.rs`, `crates/vendor/brush-core/src/lib.rs`, `crates/vendor/brush-core/src/shell.rs` | code |
| `1fcdf4aa7f` | owp: wire the rebuilt shellReservedCommandNames bindings | `packages/natives/native/index.d.ts` | code |
| `a985db7d61` | owp: register the native bridge and pin the reserved-names contract | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `crates/shell/tests/shell_names.rs`, `docs/maintaining-owp-fork.md` | code |
| `5a5c348e4d` | owp: add the shell host-command seam for tool commands | `crates/pi-shell/src/host.rs`, `crates/pi-shell/src/lib.rs`, `crates/pi-shell/src/shell.rs`, `crates/shell/tests/host_commands.rs`, `crates/shell/tests/shell_names.rs`, … (5 more) | code |
| `8d21d693b4` | owp: export the shell host-command seam across napi | `crates/pi-natives/src/shell.rs`, `crates/pi-natives/src/shell/commands.rs`, `crates/pi-shell/src/host.rs`, `crates/pi-shell/src/lib.rs`, `crates/shell/tests/host_commands.rs`, … (2 more) | code |
| `7c512d938f` | owp: register the shell host-command seam | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | docs only |
| `9068f60858` | owp: keep the reserved-names suite under the seam feature | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | docs only |
| `0cba0fa787` | owp: wire the tool command transport end to end | `packages/coding-agent/src/exec/bash-executor.ts`, `packages/coding-agent/src/modes/controllers/event-controller.ts`, `packages/coding-agent/src/tools/index.ts`, `packages/coding-agent/src/tools/output-meta-format.ts`, `packages/coding-agent/src/tools/resolve.ts`, … (2 more) | code |
| `801fb0f704` | owp: register the tool command transport and drop the unused doc-topics module | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md`, `packages/coding-agent/src/tools/doc-topics.ts` | code |
| `d37cc3f560` | owp: acknowledge the doc-topics removal so check 1 stops flagging it | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | docs only |
| `a7915ccf2b` | chore(owp): rebaseline the fork commit count to 124 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `e1a055b6b3` | owp: record tool-command dispatches and prove the transport end to end | `packages/coding-agent/src/exec/bash-executor.ts`, `packages/coding-agent/src/modes/rpc/wire/rpc-wire.generated.ts`, `packages/coding-agent/src/modes/rpc/wire/rpc-wire.schema.json`, `packages/coding-agent/src/modes/rpc/wire/state.ts`, `packages/coding-agent/src/tools/bash.ts`, … (6 more) | code |
| `7d9ea3be59` | owp: draw each tool command a bash run dispatched | `packages/tui/src/tools/bash.ts` | code |
| `042c69431f` | owp: register the transport's wire/render files and name the fork's better failure wording | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md`, `packages/coding-agent/src/tools/tool-commands.ts` | code |
| `be641e4866` | chore(owp): rebaseline the fork commit count to 128 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `e5ddfed850` | owp: make the xd:// layer consume the shared tool-command state | `packages/coding-agent/src/tools/index.ts`, `packages/coding-agent/src/tools/xdev.ts` | code |
| `2a190f16ef` | owp: correct the xd:// transport registry note | `.forklift/registry.yaml`, `AGENT.md` | docs only |
| `2f4ae23126` | owp: keep xd:// prefix stripping in the executable resolver too | `packages/coding-agent/src/tools/xdev.ts` | code |
| `4962a2a381` | chore(owp): rebaseline the fork commit count to 132 | `.forklift/registry.yaml`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `c3bbf00496` | feat(tools): make the bash command transport the default | `packages/coding-agent/CHANGELOG.md`, `packages/coding-agent/src/exec/bash-executor.ts`, `packages/coding-agent/src/extensibility/extensions/wrapper.ts`, `packages/coding-agent/src/internal-urls/xd-protocol.ts`, `packages/coding-agent/src/tools/context.ts`, … (6 more) | code |
| `c52c2e4db0` | chore(owp): register the command-transport paths and rebaseline to 133 | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `docs/maintaining-owp-fork.md` | chore |
| `4922ad4584` | style(owp): rustfmt the shell re-export block | `crates/pi-shell/src/lib.rs` | code |
| `e87b860b00` | chore(forklift): backfill feature semantics and align plan-review test | `.forklift/registry.yaml`, `.omp/rules/owp-feature-registry.md`, `.omp/skills/forklift-doctor/SKILL.md`, `.omp/skills/forklift-init/SKILL.md`, `.omp/skills/forklift-maintain/SKILL.md`, … (4 more) | chore |
| `18fd6c6b96` | chore(owp): adopt upstream rebuilt TUI after sync | `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `crates/pi-natives/src/summary.rs`, `crates/shell/src/bash/vm/proc.rs`, … (120 more) | chore |
| `caba8e8ef9` | chore(owp): complete upstream TUI migration and repair runtime seams | `.cargo/config.toml`, `.forklift/registry.yaml`, `.omp/skills/sync-upstream/SKILL.md`, `AGENT.md`, `crates/shell/tests/host_commands.rs`, … (48 more) | chore |
| `913b7a31b1` | fix(checklist): accept the pending newest row in the Fork Features check | `.omp/extensions/feature-checklist.ts`, `.omp/rules/owp-feature-registry.md` | code |
| `pending` | chore(owp): rebaseline the fork commit count to 132 | — | chore |

> **Note:** Generated from `git log upstream/main..main`. A row whose commit is still `pending` is the newest commit in the range — its hash and its file list are unknown until that commit lands, `forklift render` resolves it on the next render. Commit hashes change on every rebase — refresh this table by running `forklift render`, never by hand.
<!-- GENERATED:fork-commits:end -->

## Owned Symbols in Shared Files

The sync-upstream skill (`.omp/skills/sync-upstream/SKILL.md § Owned Symbols`) maintains the
authoritative symbol-level ownership registry. During rebase, conflicts in shared files must
preserve these specific symbols rather than taking wholesale blocks.

The most conflict-prone file is `sdk.ts`. OWP owns these symbols inside it:
- `makeSkillDiscoverer()` — skill rediscovery factory
- `skillsOverride` param in `rebuildSystemPrompt` — allows override on /new
- `disabledExtensions` spread in `skillsSettings` — threads ECC toggles
- `let sessionManager` — allows session_directory handler override
- `customPrompt: options.systemPrompt` — custom prompt in string-typed branch only

---

## Upstream Bug Fixes (Pending Upstream PR)

Bugs fixed in owp that also exist in omp. These commits should be upstreamed. During sync, if upstream fixes the same bug differently, prefer upstream and drop our commit.

| Commit | Bug | Upstream status |
|--------|-----|-----------------|
| `2e3c147c2` (upstream) | `installer.ts` uses `getAgentDir()` instead of `getPluginsDir()`, causing all plugin install/uninstall to operate on `~/.omp/agent/plugins` instead of `~/.omp/plugins`. | **Fixed upstream** — owp will pick this up on next rebase. |

Note: the `getAgentDir()` vs `getPluginsDir()` bug is latent in omp too (both resolve to `~/.omp/plugins` on stock omp since `agentDir == ~/.omp`), but becomes visible in owp where `agentDir == ~/.omp/agent`. An earlier owp commit attempted to fix this (`b396419d1`, now lost to history rebuild) but upstream independently landed `2e3c147c2`. The `@oh-my-pi/*` / `@mariozechner/*` symlink injection fix is owp-specific (package rename) and not upstream.


---

## Toolchain

The fork builds and runs against the toolchain upstream pins. After every sync, check `mise.toml`
and upstream's `rust-toolchain.toml` / `package.json#packageManager` — a moved pin breaks the build
in ways that look like fork bugs.

| Tool | Pin (in `mise.toml`) | Why it matters |
|------|----------------------|----------------|
| bun | `1.4.3` | upstream requires `bun@>=1.4`. Bun 1.3.x **silently drops setuid/setgid/sticky bits** in `fs.chmod`, so file-mode assertions (e.g. the hashline move-permissions test) fail on a stale bun. |
| rust | `nightly-2026-10-06` | upstream's `rust-toolchain.toml` pins the same nightly. `crates/pi-vfs` uses `result_option_map_or_default`, which older nightlies reject (`E0658`), so the native addon does not compile. |
| zig | `0.14.0` | native addon build dependency. |
| difftastic | `github:Wilfred/difftastic` | the structural reader for the Conflict Walk (`harness.checks.semantic_drift`). Optional: without it the walk renders git-only. |

After a version bump:

```bash
mise install                                   # pick up the new pins
mise exec -- bun --cwd=packages/natives run build   # rebuild the native addon
```

The native addon embeds a version stamp (`PI_NATIVES_VERSION_STAMP:<version>`); the loader refuses a
stale binary, so a version bump without a rebuild is a startup crash for every user.

---

## Sync Workflow

Use `.omp/commands/sync-upstream.md` to trigger the sync (LLM agent or manual).

### Step 1: Run sync.ts

The sync script handles fetch, rebase, conflict reporting, type-check, and optional push:

```bash
forklift sync --push
```

Run without `--push` for a dry run that shows what would happen. During rebase, the agent resolves conflicts using the decision tree below.

To create backup tags (pre-sync and post-sync) as remote rollback points:

```bash
forklift sync --push --tag
```

If the rebase stops with conflicts, resolve them, `git add`, then continue:

```bash
forklift sync --continue --push
```

To abort an in-progress rebase:

```bash
git rebase --abort
```

To check the last sync attempt or revert to the pre-sync HEAD:

```bash
forklift sync --status
forklift sync --revert
```

To roll back a pushed sync using a pre-sync tag:

```bash
git reset --hard sync/base/2026-06-01  # replace with actual tag
git push origin main --force-with-lease
```

### Step 2: Rebuild native addon

Always rebuild the native addon after a version bump, because `Cargo.toml` / `package.json` bumps change the `__piNativesV{major}_{minor}_{patch}` sentinel that `loader-state.js` validates at load-time. A stale `.node` file embeds the old sentinel and the compiled binary dies with `does not expose the ... version sentinel`.

```bash
mise exec -- bun --cwd=packages/natives run build
```

Verify the sentinel is correct:

```bash
strings packages/natives/native/pi_natives.*.node | grep "__piNativesV"
# must match: __piNativesV<major>_<minor>_<patch> where <major>.<minor>.<patch> == package.json#version
```

Native dependencies (e.g. `zig` for MiMalloc/zlob) are managed via `mise.toml` — run `mise install` once if the build fails due to a missing tool.

### Step 3: Verify compilation

```bash
bun check:ts
```

If type errors, the agent escalates rather than pushing.

### Step 4: Verify config compatibility

After the code changes, verify your local omp config is still valid against the new schema:

```bash
omp --validate-config 2>/dev/null || omp --help > /dev/null
```

Or simply start omp and check for schema errors in the startup output. If you see:

```
Failed to load config file models, Schema error: ...
```

The schema for `~/.omp/agent/models.yml` changed upstream. Common cases:

- A `discovery.type` value you configured is no longer valid (or was never valid) — check the current allowed values in `src/config/model-registry.ts` → `ProviderDiscoverySchema`
- A new required field was added to a provider config

Fix `~/.omp/agent/models.yml` to match the current schema before proceeding.

### Step 5: Force-push (with safety)

```bash
git push origin main --force-with-lease
```

This atomically updates `fork/main` and resets any open feature branches' merge bases.

---

## Conflict Resolution Decision Tree

When `git rebase` hits a conflict, the agent applies this logic:

```
Is the file in "Owned Files" (§ Fork Features)?
  → YES: Prefer ours, verify compilation
  → NO: Continue below

Is the conflicting hunk inside a shared file with owp-owned symbols (§ Owned Symbols)?
  → YES: Take upstream's structure, graft in owp-owned symbols, verify all survive
  → NO: Continue below

Is upstream's change a rename/refactor of something we depend on?
  → YES: Adapt ours to the new shape, verify compilation
  → NO: Continue below

Is upstream's change altering the *semantics* of an interface we depend on?
  (E.g., changing return type contract, removing a mode, restructuring data flow)
  → YES: Escalate to user ("upstream changed X; your feature Y depends on it—adapt or drop?")
  → NO: Continue below

Is the file in "Skip These Upstream Features" (§15 in porting-from-pi-mono.md)?
  → YES: Prefer upstream (we don't own it)
  → NO: Prefer upstream (benefit from upstream's work)

Result: Take upstream, verify compilation
```

### Examples

**Trivial (auto-resolve):**
- Upstream renames a utility function we call → update call site, compile
- Upstream adds a new field to a shared type we inherit from → update our consumer, compile
- Upstream reformats an unrelated file → prefer upstream
- Upstream adds a feature in a file we don't touch → prefer upstream

**Semantic (escalate to user):**
- Upstream rewrites `scanSkillsFromDir(...)` to return a different contract, incompatible with our skill grouping feature
- Upstream removes the `extensibility` system we depend on for ask/debug mode
- Upstream changes the semantics of "disabled extensions" in a way that breaks our group toggle


> **Empty commits during rebase:** If a commit from owp becomes empty during rebase, git drops it silently. This happens when upstream independently applied the same bug fix. Our "Upstream Bug Fixes (Pending Upstream PR)" table tracks these. If a commit disappears, verify its change is present in upstream's code before proceeding.
---

## Tracking Upstream-Obsoleted Fixes

When upstream independently applies the same bug fix that owp previously carried, the owp commit becomes empty during rebase and git silently drops it. By default `sync.ts` warns about every dropped commit because it could also mean a feature was accidentally lost. For commits that are *expected* to disappear, the feature registry can suppress the false-positive warning.

### Why this exists

Without tracking, every sync produces a warning like:

```
⚠️  WARNING: Commit abc1234 became empty and was dropped by rebase.
```
The agent then has to manually verify that the change is present upstream. For fixes that upstream clearly obsoleted, this manual check is pure overhead and trains the agent to ignore warnings. Tracking them makes the warning signal noisy-free.

### How to add an entry

1. Identify the pre-rebase hash of the dropped commit (from `git log upstream/main..main` before the next rebase, or from `git reflog`).
2. Find the upstream commit that made the fix unnecessary (e.g., `git log upstream/main --grep="..."` or browsing upstream history).
3. Open `.omp/skills/sync-upstream/feature-registry.yaml`.
4. On the feature that owns the fix, add an `obsoleted_fixes` array entry:

   ```yaml
   - name: "Fix isBunBinary in compiled binary"
     owned_paths:
       - "packages/coding-agent/src/config.ts"
     obsoleted_fixes:
       - pre_rebase_hash: "a1b2c3d4e5f6..."
         description: "Corrected isBunBinary check for compiled binaries"
         upstream_obsoleted_in: "deadbeef1234..."
   ```
5. Regenerate `SKILL.md`:
   ```bash
   forklift render
   ```

### How sync.ts uses it

During the empty-commit check (`sync.ts` § Rebase), the script builds a `Set<string>` of all `pre_rebase_hash` values from every feature's `obsoleted_fixes`. If a dropped commit hash matches a tracked obsoleted fix, the script prints an informational message instead of the warning:

```
ℹ️  Commit abc1234 was dropped by rebase (expected — tracked as obsoleted fix).
```

If a commit drops and is **not** in the set, the full warning is still emitted so the agent investigates.

---

## Implementing New Features

### Design for rebase survival

Features that own their own files rebase cleanly. Features that scatter inline code through
`sdk.ts` conflict on every sync. Before implementing:

- **Put logic in new files** under `src/modes/`, `src/config/`, or `src/capability/`.
  Import and call from the minimum number of shared callsites.
- **Minimize sdk.ts surface.** One import + one constructor arg = one conflict hunk.
  Six scattered additions = six conflict hunks.
- **Extend shared types, don't fork them.** Add literals to existing unions rather than
  creating parallel types.
- **Use extension hooks** when they exist (event handlers, extensionRunner).
- **Update the feature registry** in `.omp/skills/sync-upstream/feature-registry.yaml` in the same
  commit that touches shared files. This is the single source of truth; both `sync.ts` and the
  generated `SKILL.md` consume it. After editing the YAML, regenerate `SKILL.md`:
  ```bash
  forklift render
  ```

### Git workflow

1. Create a feature branch off upstream/main:
   ```bash
   git fetch upstream
   git checkout -b feat/my-feature upstream/main
   # ... implement
   git push origin feat/my-feature
   ```

2. Open a PR to fork/main. Merge strategy: **squash**.

3. After merge, run `forklift render` to regenerate the Fork Features table from git history.

4. Audit the contact surface:
   - How many hunks does this commit add to sdk.ts?
   - What shared-file symbols does it own? (add to `feature-registry.yaml` § owned_symbols)
   - Are all owned files listed in `feature-registry.yaml` § features?
     Run `forklift sync --dry-run` to confirm no unregistered files.

---

## Handling Open PRs During Sync

If you have open feature branches:

1. The rebase of `fork/main` doesn't touch them initially
2. After `fork/main` is updated, each feature branch's merge base moves
3. The agent or you can rebase the feature branch against the new `upstream/main`:
   ```bash
   git rebase upstream/main feat/my-next-feature
   ```

This is independent of the `fork/main` rebase — no conflicts propagate.

---

## Keeping Identity Safe

The identity commit (`0ab96c1da`, README fork marker) must survive every rebase. It owns `README.md` only.

**If upstream changes README:**
- Rebase conflict on README
- Agent takes upstream version, then cherry-picks the identity commit's README changes back on top
- Or: agent takes ours, then manually syncs any substantial upstream README changes
- Document the choice in the commit message

---

## What If a Feature Breaks After Sync?

If `bun check:ts` fails after rebase:

1. The agent does not push
2. The agent either:
   - Fixes the conflict and re-checks (if it's a trivial shape mismatch), or
   - Escalates to you with the error and the conflicted files

3. You resolve the issue, verify `bun check:ts` again, then manually push:
   ```bash
   git push origin main --force-with-lease
   ```

---

## Sync Frequency

Recommend weekly syncs or before each feature launch. omp moves fast (~17 commits/day), so waiting >2 weeks risks larger conflict surface.

Monitor upstream for major refactors or breaking changes in your owned files/interfaces. The porting doc `§15` helps the agent recognize these.

---

## Rollback

If a sync goes wrong, use the automatic revert before pushing:

```bash
forklift sync --revert
```

This resets `fork/main` to the exact pre-sync commit recorded in `~/.omp/sync-state.json`. It only works if the sync was not yet marked `completed`; completed syncs must be reverted manually to avoid accidentally discarding upstream changes.

Check sync history anytime:

```bash
forklift sync --status
```

Manual fallback:

```bash
git rebase --abort          # during rebase
git reset --hard ORIG_HEAD  # after a bad rebase completed (if you didn't push)
git push origin main --force-with-lease
```

The append-only log at `~/.omp/sync-log.jsonl` records every attempt, so you can correlate regression patterns with specific upstream bases. Feature branches are unaffected by revert; they still have their old merge base. Re-run the sync when ready.

---

## Reference: omp Intentional Divergences

From `docs/porting-from-pi-mono.md §15`. **owp should not override these** during sync:

- `StatusLineComponent` instead of `FooterDataProvider`
- `.omp/` namespace instead of `.pi/`
- Multi-credential auth with round-robin instead of single-credential
- Capability-based discovery system
- MCP/Exa/SSH integrations
- LSP writethrough
- Bash interception

If upstream changes one of these, escalate to user.

---

## Monitoring & Escalation Checklist

**Before sync:**
- [ ] Check upstream's recent commits for changes to your owned files
- [ ] Read any recent CHANGELOG entries in omp for breaking changes

**During sync:**
- [ ] Agent logs all conflicts and resolutions
- [ ] If `packages/natives/` or `crates/` changed: rebuild native addon (`mise exec -- bun --cwd=packages/natives run build`)
- [ ] After conflict resolution: `grep -rn '<<<<<<' packages/` returns no results
- [ ] After conflict resolution: `bunx tsgo -p tsconfig.json --noEmit` has no NEW errors
- [ ] After conflict resolution: all owp-owned symbols verified present (see § Owned Symbols)
- [ ] If owp deps were added: `bun install` run and bun.lock committed
- [ ] Type check passes before push
- [ ] Identity commit still present on main

---

## Asking for Help

If the sync agent escalates:

1. Read the escalation message and conflicted files
2. Decide: adapt your feature or drop the upstream change?
3. Resolve manually, then push

If stuck, refer to:
- Your feature's commit message (describes intent and dependencies)
- This doc's decision tree
- `docs/porting-from-pi-mono.md` for omp's own policies
