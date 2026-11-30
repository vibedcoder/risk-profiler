# @zagvar/helm-hono

## 0.1.1

### Patch Changes

- 4ed0b07: Refresh dependencies within their current major versions, including zod 4.6.
  The CLI's interactive `profile` command is updated for `@clack/prompts` 1.9,
  and its README shows the `--input`, `--definition` and `--jdm` flags the
  commands require.
- Updated dependencies [4ed0b07]
- Updated dependencies [4ed0b07]
  - @zagvar/helm-types@0.1.1
  - @zagvar/helm-core@0.1.1

## 0.1.0

### Initial Release

- Publish the Hono REST adapter for Helm under the `@zagvar` scope.
- Include endpoints for health checks, definitions, questions, validation,
  single evaluation, JSON batch evaluation, and CSV batch evaluation.
