---
description: Remind agent to update the feature registry when modifying fork-owned symbols or shared files
globs:
  - "packages/coding-agent/src/sdk.ts"
  - "packages/coding-agent/src/config/model-registry.ts"
  - "packages/coding-agent/src/config/settings-schema.ts"
  - "packages/coding-agent/src/modes/components/status-line/presets.ts"
  - "packages/coding-agent/src/modes/components/status-line/segments.ts"
  - "packages/coding-agent/src/modes/components/status-line-segment-editor.ts"
  - "packages/coding-agent/src/modes/components/settings-selector.ts"
  - "packages/coding-agent/src/modes/components/theme/theme.ts"
  - "packages/tui/src/components/settings-list.ts"
  - "packages/ai/src/types.ts"
  - "packages/ai/src/providers/anthropic.ts"
alwaysApply: false
---
<!-- forklift v1 -->

When modifying shared files that contain fork-owned symbols:
1. Ensure `.forklift/registry.yaml` is updated under `owned_symbols` to list the new or modified symbol names.
2. Run `forklift render` to update the sync-upstream `SKILL.md`.

When modifying shared files that contain OWP fork-owned symbols (such as `settings-selector.ts`, `settings-list.ts`, `theme.ts`, `sdk.ts`, `model-registry.ts`):

1. Ensure `.forklift/registry.yaml` is updated under `owned_symbols`.
2. Run `forklift render` to update the sync-upstream `SKILL.md`.
