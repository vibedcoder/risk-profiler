// Changesets bumps package.json only. The MCP Registry needs server.json's
// version fields to match the published npm version, so this copies it over.
// Run with --check to fail instead of writing (useful in CI).
import { readFileSync, writeFileSync } from 'node:fs';

const pkgUrl = new URL('../package.json', import.meta.url);
const serverUrl = new URL('../server.json', import.meta.url);
const pkg = JSON.parse(readFileSync(pkgUrl, 'utf8'));
const server = JSON.parse(readFileSync(serverUrl, 'utf8'));

if (server.name !== pkg.mcpName) {
  throw new Error(
    `server.json name "${server.name}" must equal package.json mcpName "${pkg.mcpName}".`,
  );
}

const next = structuredClone(server);
next.version = pkg.version;
for (const entry of next.packages ?? []) {
  if (entry.identifier === pkg.name) entry.version = pkg.version;
}

const before = JSON.stringify(server, null, 2) + '\n';
const after = JSON.stringify(next, null, 2) + '\n';

if (process.argv.includes('--check')) {
  if (before !== after) {
    console.error(`server.json is out of date; expected version ${pkg.version}.`);
    process.exit(1);
  }
} else if (before !== after) {
  writeFileSync(serverUrl, after);
  console.log(`server.json updated to ${pkg.version}.`);
}
