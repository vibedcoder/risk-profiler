#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';
import { RiskProfilerEngine } from '@zagvar/helm-core';
import type { RiskProfileDefinitionInput } from '@zagvar/helm-types';
import { createHelmMcpServer, PACKAGE_VERSION } from './server.js';

const USAGE = `zagvar-helm-mcp ${PACKAGE_VERSION}

Serves the Helm risk profiling engine to MCP clients over stdio.

Usage:
  zagvar-helm-mcp [--definition <path>]

Options:
  --definition <path>  Custom risk-profile definition (JSON). Also read from
                       the HELM_DEFINITION environment variable.
  -h, --help           Show this help.
  -v, --version        Show the version.
`;

// stdout carries JSON-RPC, so everything human-readable goes to stderr.
const log = (message: string): void => {
  process.stderr.write(`[helm-mcp] ${message}\n`);
};

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      definition: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    strict: true,
  });

  if (values.help === true) {
    process.stderr.write(USAGE);
    return;
  }
  if (values.version === true) {
    process.stderr.write(`${PACKAGE_VERSION}\n`);
    return;
  }

  const definitionPath = values.definition ?? process.env.HELM_DEFINITION;
  // The engine validates the definition against its schema and compiles it
  // once at startup, so a bad file fails here rather than on the first call.
  const definition =
    definitionPath !== undefined && definitionPath !== ''
      ? await readDefinition(definitionPath)
      : undefined;
  let engine: RiskProfilerEngine;
  try {
    engine = new RiskProfilerEngine(
      definition !== undefined ? { definition } : {},
    );
  } catch (error) {
    throw new Error(
      `Invalid definition in ${definitionPath ?? 'input'}:\n${formatError(error)}`,
    );
  }

  const handle = serveStdio(() => createHelmMcpServer({ engine }), {
    onerror: (error) => log(`error: ${error.message}`),
  });

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await handle.close();
    engine.dispose();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  // The client closing stdin ends the session.
  process.stdin.on('close', () => void shutdown());

  log(
    `serving ${engine.definition.id} v${engine.definition.version} over stdio`,
  );
}

async function readDefinition(
  path: string,
): Promise<RiskProfileDefinitionInput> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as RiskProfileDefinitionInput;
  } catch (error) {
    throw new Error(`Could not read definition ${path}: ${formatError(error)}`);
  }
}

function formatError(error: unknown): string {
  // Checked by shape too, in case helm-core resolves its own copy of zod.
  if (
    error instanceof z.ZodError ||
    (error instanceof Error && error.name === 'ZodError' && 'issues' in error)
  ) {
    return z.prettifyError(error as z.ZodError);
  }
  return error instanceof Error ? error.message : String(error);
}

main().catch((error: unknown) => {
  log(formatError(error));
  process.exit(1);
});
