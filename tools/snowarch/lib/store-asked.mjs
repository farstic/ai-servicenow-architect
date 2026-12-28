// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C309 — the store that the Mode line, `mode`, the installer's last screen and the banner's cache speak of: one rule for the four.
 *
 * A module of its own, because the banner asks it on its fast path, which loads nothing of the doctor.
 */
import { globalStorePath, standsAt } from '../../../packages/snowarch/dist/store/paths.js';
import { storePath } from './local-paths.mjs';

export function storeAsked({ root, env = process.env }) {
  const path = env.SNOW_STORE || storePath(root);
  // Not there is an answer of its own: the server then reads the store in the user's own folder (`--global`), unless SNOW_STORE names one. A drive that is
  // not connected is another thing, and nobody can say what the store on it holds.
  return standsAt(path).state === 'missing' && !env.SNOW_STORE ? globalStorePath() : path;
}
