import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface ServerJson {
  name: string;
  description: string;
  version: string;
  packages: { identifier: string; version: string }[];
}

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) as T;

const pkg = read<{ name: string; version: string; mcpName: string }>(
  'package.json',
);
const server = read<ServerJson>('server.json');

describe('server.json for the MCP Registry', () => {
  it('uses the package mcpName as its registry name', () => {
    expect(server.name).toBe(pkg.mcpName);
  });

  it('matches the package version (run pnpm version-packages to sync)', () => {
    expect(server.version).toBe(pkg.version);
    const entry = server.packages.find((p) => p.identifier === pkg.name);
    expect(entry?.version).toBe(pkg.version);
  });

  it('keeps the description within the registry limit', () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
  });
});
