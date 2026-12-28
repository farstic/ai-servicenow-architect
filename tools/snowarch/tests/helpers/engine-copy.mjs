// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/** A made-up project in which the engine, or a part of it, runs: one place for what it needs of this checkout. */
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
/**
 * What the library takes from the server's build: the masking of a proxy address (ARC-09-C371). The server's package.json is what tells Node 20 that
 * the built file is a module.
 */
const BUILT = ['packages/snowarch/package.json', 'packages/snowarch/dist/servicenow/proxy-values.js'];

const copy = (root, paths) => {
  for (const path of paths) cpSync(join(REPO, ...path.split('/')), join(root, ...path.split('/')), { recursive: true });
};

/** The whole library and the hooks. */
export const copyEngine = (root) => copy(root, ['tools/snowarch/lib', 'tools/snowarch/hooks', 'packages/contract/lib', ...BUILT]);
/** Single files of the library, by name. */
export const copyLibrary = (root, files) => copy(root, [...files.map((f) => `tools/snowarch/lib/${f}`), ...BUILT]);
