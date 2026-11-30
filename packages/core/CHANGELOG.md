# @zagvar/helm-core

## 0.1.1

### Patch Changes

- 4ed0b07: Refresh dependencies within their current major versions, including zod 4.6.
  The CLI's interactive `profile` command is updated for `@clack/prompts` 1.9,
  and its README shows the `--input`, `--definition` and `--jdm` flags the
  commands require.
- 4ed0b07: Upgrade `@gorules/zen-engine` to 2.x. The public API and evaluation results are
  unchanged.
- Updated dependencies [4ed0b07]
  - @zagvar/helm-types@0.1.1

## 0.1.0

### Initial Release

- Publish the core Helm evaluation engine under the `@zagvar` scope.
- Include the default risk profile definition, custom definition support,
  batch evaluation, CSV parsing, and JDM compilation helpers.
