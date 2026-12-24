// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceNowClient } from '../../src/servicenow/client.js';
import type { FluentCheck } from '../../src/servicenow/probes.js';
import { dispatchFluentAction, fluentToolManifest } from '../../src/tools/fluent.js';
import { withPreset } from '../helpers/preset.js';
import { trackTempDir } from '../helpers/server-child.js';

withPreset('full');

/**
 * ARC-09-C311 — the tools that start the ServiceNow SDK.
 *
 * They started `npx`. On Windows that is `npx.cmd`, which a direct start does not find, so an SDK that was installed was
 * "not found". Elsewhere `npx` downloads a missing package without a question when it has no terminal, so "not found"
 * never came at all. Now the tool takes the package that the probe finds and starts, with Node itself, the file that its
 * command `now-sdk` names.
 */
const ECHO = 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n';
const NAMES = { sdk: 'bin/index.js', 'now-sdk': 'bin/index.js', 'now-sdk-debug': 'bin/debug.js' };

/** The package as npm leaves it below a root, with the shape of the real one: three commands, and no package.json among its exports. */
function install(root: string, bin: unknown = NAMES): string {
  const dir = join(root, '@servicenow', 'sdk');
  mkdirSync(join(dir, 'bin'), { recursive: true });
  writeFileSync(join(dir, 'bin', 'index.js'), ECHO);
  writeFileSync(join(dir, 'package.json'), JSON.stringify(
    { name: '@servicenow/sdk', version: '0.0.0-fixture', bin, exports: { './api': './dist/api/index.js' } }));
  return join(dir, 'package.json');
}

const call = (tool: string, args: Record<string, unknown>, machine?: unknown): Promise<any> =>
  (dispatchFluentAction as (...all: unknown[]) => Promise<any>)({} as ServiceNowClient, tool, args, ...(machine ? [machine] : []));

let prefix = '';
beforeEach(() => {
  // A space in the path, as in the folder of many Windows accounts.
  prefix = trackTempDir(mkdtempSync(join(tmpdir(), 'npm prefix-')));
  vi.stubEnv('npm_config_prefix', prefix);
  // Whatever a tool starts here, it must not fetch the real package: 57 MB, and a test that needs a network.
  vi.stubEnv('npm_config_offline', 'true');
  vi.stubEnv('npm_config_cache', join(prefix, 'cache'));
  vi.stubEnv('npm_config_update_notifier', 'false');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('ARC-09-C311 — a package installed for the user is found by npm and started by Node', () => {
  const globalRoot = () => (process.platform === 'win32' ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules'));

  it.each([
    ['snow_fluent_explain', { topic: 'tables' }, 'explain'],
    ['snow_fluent_init', { name: 'example-app' }, 'init'],
    ['snow_fluent_build', {}, 'build'],
    ['snow_fluent_validate', {}, 'validate'],
  ])('%s reaches it', async (tool, args, command) => {
    install(globalRoot());
    const { output } = await call(tool, args);
    expect(JSON.parse(output)[0]).toBe(command);
  });

  it('an argument arrives unchanged, whatever a command interpreter would make of it', async () => {
    install(globalRoot());
    const topic = 'tables & fields | "quoted" %PATH% $HOME ^ (all)';
    const { output } = await call('snow_fluent_explain', { topic });
    expect(JSON.parse(output)).toEqual(['explain', topic]);
  });
});

describe('ARC-09-C311 — what is started, and what is not', () => {
  let started: Array<{ file: string; args: string[] }> = [];
  const machine = (found: FluentCheck, over: Record<string, unknown> = {}) => ({
    find: () => found,
    start: async (file: string, args: string[]) => { started.push({ file, args }); return { stdout: 'done', stderr: '' }; },
    npm: 'npm.cmd',
    ...over,
  });
  const installed = (bin: unknown): FluentCheck => ({ installed: true, where: install(join(prefix, 'here'), bin) });
  const refusal = async (tool: string, args: Record<string, unknown>, m: unknown) => {
    const error = await call(tool, args, m).then(() => null, (e: unknown) => e as { code: string; message: string });
    expect(error, `${tool} did not refuse`).not.toBeNull();
    return error!;
  };
  beforeEach(() => { started = []; });

  it.each([
    ['a list of commands', NAMES, join('bin', 'index.js')],
    ['one file', 'cli.js', 'cli.js'],
  ])('the file of the command `now-sdk`, when the package gives %s', async (_what, bin, file) => {
    await call('snow_fluent_explain', { topic: 'tables' }, machine(installed(bin)));
    expect(started).toEqual([{ file: join(prefix, 'here', '@servicenow', 'sdk', file), args: ['explain', 'tables'] }]);
  });

  it.each([
    ['names no command', undefined],
    ['names other commands only', { 'now-sdk-debug': 'bin/debug.js' }],
    ['names something that is no file', { 'now-sdk': '' }],
  ])('a package that %s is said to be broken, and nothing is started', async (_what, bin) => {
    const error = await refusal('snow_fluent_explain', { topic: 'tables' }, machine(installed(bin)));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toContain('Install it again with: npm.cmd i -g @servicenow/sdk');
    expect(started).toEqual([]);
  });

  it.each([
    ['snow_fluent_explain', { topic: 'tables' }], ['snow_fluent_init', { name: 'example-app' }], ['snow_fluent_build', {}], ['snow_fluent_validate', {}],
  ])('%s without the package says how to install it, and nothing is started', async (tool, args) => {
    const error = await refusal(tool, args, machine({ installed: false }));
    expect(error.code).toBe('FLUENT_NOT_INSTALLED');
    expect(error.message).toBe('The ServiceNow SDK is not installed. Install it with: npm.cmd i -g @servicenow/sdk');
    expect(started).toEqual([]);
  });

  it('build gives the SDK its folder as the argument that the SDK takes, and never as an option', async () => {
    // `now-sdk build <source>` (application-development/servicenow-sdk/servicenow-sdk-cli-commands.md). An option it does not know is
    // ignored, so `--directory` built the folder of the server. A path from the root cannot be read as an option.
    await call('snow_fluent_build', { directory: 'apps/first app' }, machine(installed(NAMES)));
    await call('snow_fluent_build', { directory: '--profile' }, machine(installed(NAMES)));
    await call('snow_fluent_build', {}, machine(installed(NAMES)));
    expect(started.map((s) => s.args)).toEqual([['build', resolve('apps/first app')], ['build', resolve('--profile')], ['build']]);
  });

  it.each([
    ['what it wrote as errors', { stderr: 'no such topic', stdout: '', code: 1 }, 'now-sdk error: no such topic'],
    ['what it wrote, when it wrote no errors', { stderr: '', stdout: 'Build failed: 2 errors', code: 1 }, 'now-sdk error: Build failed: 2 errors'],
    ['its own error beside a warning of Node', { stderr: '(node:1) Warning: old\n', stdout: '[now-sdk] ERROR: Build failed\n', code: 1 },
      'now-sdk error: [now-sdk] ERROR: Build failed\n(node:1) Warning: old'],
    ['that it did not finish in time', { stderr: '', stdout: '', killed: true, code: null }, 'now-sdk error: it did not finish within 30 seconds'],
    ['its exit code, when it wrote nothing', { stderr: '', stdout: '', code: 3 }, 'now-sdk error: it ended with exit code 3'],
  ])('a run that fails says %s, and shows no path of this computer', async (_what, failure, message) => {
    const start = async () => { throw Object.assign(new Error(`Command failed: ${process.execPath} ${prefix}`), failure); };
    const error = await refusal('snow_fluent_explain', { topic: 'tables' }, machine(installed(NAMES), { start }));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toBe(message);
  });

  it('no description tells the model that npx runs', () => {
    expect(fluentToolManifest().filter((t) => /npx/.test(t.description)).map((t) => t.name)).toEqual([]);
  });
});
