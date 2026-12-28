// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * What the session-start hook wrote, read as Claude Code reads it (ARC-09-C413): one JSON object, with the same text for the user (`systemMessage`)
 * and for Claude (`additionalContext`). Every test that reads the banner's lines from the program takes them from here.
 */
import assert from 'node:assert/strict';

/** Claude Code's own limit for each field. */
export const FIELD_CAP = 10_000;

export function bannerText(stdout) {
  let said;
  try { said = JSON.parse(stdout); } catch { assert.fail(`the hook did not write one JSON object: ${JSON.stringify(stdout)}`); }
  assert.deepEqual(Object.keys(said).sort(), ['hookSpecificOutput', 'systemMessage']);
  assert.deepEqual(said.hookSpecificOutput, { hookEventName: 'SessionStart', additionalContext: said.systemMessage }, 'the user and Claude read two texts');
  assert.ok(said.systemMessage.length < FIELD_CAP, `${said.systemMessage.length} characters`);
  assert.match(stdout, /^[\x20-\x7e]*\n$/, 'a character that a code page of Windows can spoil, or a second line');
  return said.systemMessage;
}
export const bannerLines = (stdout) => bannerText(stdout).split('\n');
