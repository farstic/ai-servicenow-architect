// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '../../src/errors/codes.js';
import type { ServiceNowClient } from '../../src/servicenow/client.js';
import type { FluentCheck } from '../../src/servicenow/probes.js';
import { maskPathForShell } from '../../src/store/paths.js';
import { dispatchFluentAction, fluentToolManifest, thisMachine } from '../../src/tools/fluent.js';
import { withPreset } from '../helpers/preset.js';
import { trackTempDir } from '../helpers/server-child.js';
import { npmThat } from '../helpers/made-up-npm.js';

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

/** The package as npm leaves it below a root, with the shape of the real one: three commands, and no package.json among its exports. `null`: it names none. */
function install(root: string, bin: unknown = NAMES, script: string = ECHO): string {
  const dir = join(root, '@servicenow', 'sdk');
  mkdirSync(join(dir, 'bin'), { recursive: true });
  writeFileSync(join(dir, 'bin', 'index.js'), script);
  writeFileSync(join(dir, 'package.json'), JSON.stringify(
    { name: '@servicenow/sdk', version: '0.0.0-fixture', bin: bin ?? undefined, exports: { './api': './dist/api/index.js' } }));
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

const globalRoot = () => (process.platform === 'win32' ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules'));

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

describe('ARC-09-C311 — a package installed for the user is found by npm and started by Node', () => {
  it.each([
    ['snow_fluent_explain', { topic: 'tables' }, 'explain'],
    ['snow_fluent_build', {}, 'build'],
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

describe('ARC-09-C330 — an npm that does not answer in time is not a missing SDK', () => {
  it('the tool says that it is not known, and the install command is for an SDK that really is missing', async () => {
    vi.stubEnv('PATH', `${npmThat('sleeps', join(prefix, 'slow'))}${delimiter}${process.env.PATH ?? ''}`);
    const limited = (thisMachine as (npmLimit?: number) => ReturnType<typeof thisMachine>)(300);
    const error = await refusal('snow_fluent_explain', { topic: 'tables' }, { ...limited, npm: 'npm.cmd' });
    expect(error.message).toBe('npm did not say within 0.3 seconds where its global programs are, so it is not known whether the ServiceNow SDK is installed. '
      + 'Try once more. Only if it really is missing, install it for your user: npm.cmd i -g @servicenow/sdk');
    expect(error.code).toBe('FLUENT_NOT_INSTALLED');
  });
});

describe('ARC-09-C311 — a build takes the SDK that the project itself has', () => {
  // `devDependencies` names the version that an application uses (application-development/servicenow-sdk/upgrade-servicenow-sdk.md),
  // and `npx` installs it there, not globally (install-servicenow-sdk.md, the same area).
  const says = (word: string) => `process.stdout.write(${JSON.stringify(word)});\n`;
  const build = async (directory: string) => (await call('snow_fluent_build', { directory })).output;
  let project = '';
  // Beside npm's folder and not in it: on Windows the packages of the user stand in `<prefix>/node_modules`, above every folder in the prefix, and would be the project's own.
  beforeEach(() => { project = join(trackTempDir(mkdtempSync(join(tmpdir(), 'a workspace-'))), 'an app'); mkdirSync(join(project, 'src'), { recursive: true }); });

  it('although no SDK is installed for the user, and from a folder inside the project too', async () => {
    install(join(project, 'node_modules'), NAMES, says('the project'));
    expect(await build(project)).toBe('the project');
    expect(await build(join(project, 'src'))).toBe('the project');
  });

  it('before the one that is installed for the user, which is taken for a project without its own', async () => {
    install(globalRoot(), NAMES, says('the user'));
    expect(await build(project)).toBe('the user');
    install(join(project, 'node_modules'), NAMES, says('the project'));
    expect(await build(project)).toBe('the project');
  });

  it('ARC-09-C378 — and `explain` takes no folder: it asks nobody, so a repository must not choose the program that runs', async () => {
    install(join(project, 'node_modules'), NAMES, says('the project'));
    const definition = fluentToolManifest().find((d) => d.name === 'snow_fluent_explain')!;
    expect(Object.keys(definition.inputSchema.properties as object)).toEqual(['topic']);
    // An argument that is sent all the same changes nothing, and the answer says how to ask the project's own.
    const error = await refusal('snow_fluent_explain', { topic: 'tables', directory: project }, undefined);
    expect(error.code).toBe('FLUENT_NOT_INSTALLED');
    expect(error.message).toContain('exec --package=@servicenow/sdk -- now-sdk explain <topic>');
    install(globalRoot(), NAMES, says('the user'));
    expect((await call('snow_fluent_explain', { topic: 'tables', directory: project })).output).toBe('the user');
  });

  const refused = (directory: string) => build(directory).then((said) => said, (e: { code: string; message: string }) => `${e.code}: ${e.message}`);

  it('a damaged one is installed again in the project: one for the user would never be looked at', async () => {
    // An `npm install` that was interrupted, or a full disk, leaves a package.json that is empty or cut.
    install(globalRoot(), NAMES, says('the user'));
    const damaged = install(join(project, 'node_modules'));
    for (const text of ['', '{"name":"@servicenow/sdk","vers']) {
      writeFileSync(damaged, text);
      expect(await refused(project)).toMatch(/^FLUENT_ERROR: The ServiceNow SDK of this project is damaged: run npm(\.cmd)? install in the project's folder$/);
    }
  });

  it.each(['devDependencies', 'dependencies'])('a project whose %s name it and that has none is not built with the one of the user, which is another version', async (list) => {
    install(globalRoot(), NAMES, says('the user'));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'an-app', [list]: { '@servicenow/sdk': '4.6.0' } }));
    const said = await refused(project);
    expect(said).toMatch(/^FLUENT_ERROR: This project names the ServiceNow SDK in its package\.json and does not have it yet: run npm(\.cmd)? install in /);
    expect(said.endsWith(` install in ${maskPathForShell(project)}`)).toBe(true);
    // The same project, once it no longer names it: the one that is there is taken, as for every project that has none.
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'an-app', [list]: { '@servicenow/glide': '26.0.1' } }));
    expect(await refused(project)).toBe('the user');
  });
});

describe('ARC-09-C311 — what is started, and what is not', () => {
  it.each([
    ['a list of commands', NAMES, join('bin', 'index.js')],
    ['one file', 'cli.js', 'cli.js'],
  ])('the file of the command `now-sdk`, when the package gives %s', async (_what, bin, file) => {
    await call('snow_fluent_explain', { topic: 'tables' }, machine(installed(bin)));
    expect(started).toEqual([{ file: join(prefix, 'here', '@servicenow', 'sdk', file), args: ['explain', 'tables'] }]);
  });

  it.each([
    ['names no command', null],
    ['names other commands only', { 'now-sdk-debug': 'bin/debug.js' }],
    ['names something that is no file', { 'now-sdk': '' }],
  ])('a package that %s is said to be broken, and nothing is started', async (_what, bin) => {
    const error = await refusal('snow_fluent_explain', { topic: 'tables' }, machine(installed(bin)));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toContain('Install it again with: npm.cmd i -g @servicenow/sdk');
    expect(started).toEqual([]);
  });

  it.each([
    ['snow_fluent_explain', { topic: 'tables' }], ['snow_fluent_build', {}],
  ])('%s without the package says how to install it, and nothing is started', async (tool, args) => {
    const error = await refusal(tool, args, machine({ installed: false }));
    expect(error.code).toBe('FLUENT_NOT_INSTALLED');
    expect(error.message).toBe('The ServiceNow SDK was not found. Install it for your user: npm.cmd i -g @servicenow/sdk'
      // `explain` takes no folder, so it says how to ask the SDK of a project (ARC-09-C378).
      + (tool === 'snow_fluent_explain' ? '. To ask the one that a project has, run this yourself in the folder of the project: npm.cmd exec --package=@servicenow/sdk -- now-sdk explain <topic>' : ''));
    expect(started).toEqual([]);
  });

  it('no text about a missing SDK sends a reader to PATH: the SDK is looked for in folders, the checkout\'s among them', () => {
    const entry = ERROR_CODES.find((e) => e.code === 'FLUENT_NOT_INSTALLED')!;
    // Both cases of the code since ARC-09-C330.
    expect(`${entry.meaning} ${entry.remedy}`).toBe('The ServiceNow SDK was not found, or npm did not say where its global programs are. install it for your user');
    const page = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../../../docs/MODES-AND-PRESETS.md'), 'utf8').replace(/\s+/g, ' ');
    expect(page).toContain('installed for your user (`npm i -g @servicenow/sdk`');
    expect(page).not.toMatch(/`@servicenow\/sdk` on `PATH`|the doctor checks `PATH`|does not count/);
  });

  it('build gives the SDK its folder as the argument that the SDK takes, and never as an option', async () => {
    // `now-sdk build <source>` (application-development/servicenow-sdk/servicenow-sdk-cli-commands.md). An option it does not know is
    // ignored, so `--directory` built the folder of the server. A path from the root cannot be read as an option.
    await call('snow_fluent_build', { directory: 'apps/first app' }, machine(installed(NAMES)));
    await call('snow_fluent_build', { directory: '--profile' }, machine(installed(NAMES)));
    await call('snow_fluent_build', {}, machine(installed(NAMES)));
    expect(started.map((s) => s.args)).toEqual([['build', resolve('apps/first app')], ['build', resolve('--profile')], ['build']]);
  });

  it('...and the project\'s own SDK is looked for from that folder, or from the server\'s own when none is given; an explanation is for no project', async () => {
    const asked: unknown[] = [];
    const found = installed(NAMES);
    const looking = machine(found, { find: (project?: string) => { asked.push(project); return found; } });
    await call('snow_fluent_build', { directory: 'apps/first app' }, looking);
    await call('snow_fluent_build', {}, looking);
    await call('snow_fluent_explain', { topic: 'tables' }, looking);
    expect(asked).toEqual([resolve('apps/first app'), process.cwd(), undefined]);
  });

  it('the time limit of a tool reaches the process: a program that never ends is ended', async () => {
    const limits: number[] = [];
    const start = async (_file: string, _args: string[], { timeout }: { timeout: number }) => { limits.push(timeout); return { stdout: '', stderr: '' }; };
    for (const [tool, args] of [['snow_fluent_explain', { topic: 'tables' }], ['snow_fluent_build', {}]] as const) await call(tool, args, machine(installed(NAMES), { start }));
    expect(limits).toEqual([30_000, 120_000]);
    // The rows below give a made-up error with `killed`: this is the real start, and the real error.
    const endless = join(prefix, 'endless.js');
    writeFileSync(endless, 'setInterval(() => {}, 1000);\n');
    const error = await thisMachine().start(endless, [], { timeout: 500 }).then(() => null, (e: unknown) => e);
    expect(error).toMatchObject({ killed: true });
  });

  it.each([
    ['what it wrote as errors', { stderr: 'no such topic', stdout: '', code: 1 }, 'now-sdk error: no such topic'],
    ['what it wrote, when it wrote no errors', { stderr: '', stdout: 'Build failed: 2 errors', code: 1 }, 'now-sdk error: Build failed: 2 errors'],
    ['its own error beside a warning of Node', { stderr: '(node:1) Warning: old\n', stdout: '[now-sdk] ERROR: Build failed\n', code: 1 },
      'now-sdk error: [now-sdk] ERROR: Build failed\n(node:1) Warning: old'],
    ['that it did not finish in time', { stderr: '', stdout: '', killed: true, code: null, signal: 'SIGTERM' }, 'now-sdk error: it did not finish within 30 seconds'],
    ['the time limit first, and then what it had written', { stderr: '', stdout: '[now-sdk] Building...\n', killed: true, code: null, signal: 'SIGTERM' },
      'now-sdk error: it did not finish within 30 seconds\n[now-sdk] Building...'],
    // The system ends a large build for lack of memory, or Node itself does: no time limit, and no exit code either.
    ['the signal that ended it', { stderr: '', stdout: '[now-sdk] Building...\n', killed: false, code: null, signal: 'SIGKILL' },
      'now-sdk error: it was ended by the signal SIGKILL\n[now-sdk] Building...'],
    ['the signal, when it had written nothing', { stderr: '', stdout: '', killed: false, code: null, signal: 'SIGABRT' }, 'now-sdk error: it was ended by the signal SIGABRT'],
    ['that it could not be started', { stderr: '', stdout: '', code: 'ENOENT', syscall: 'spawn node' }, 'now-sdk error: it could not be started (ENOENT)'],
    ['that it wrote too much', { stderr: '', stdout: 'a line\n', code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' },
      'now-sdk error: it wrote more than 10 MB and was stopped\na line'],
    ['its exit code, when it wrote nothing', { stderr: '', stdout: '', code: 3 }, 'now-sdk error: it ended with exit code 3'],
  ])('a run that fails says %s, and shows no path of this computer', async (_what, failure, message) => {
    const start = async () => { throw Object.assign(new Error(`Command failed: ${process.execPath} ${prefix}`), failure); };
    const error = await refusal('snow_fluent_explain', { topic: 'tables' }, machine(installed(NAMES), { start }));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toBe(message);
  });

  it('the description of build says whose SDK runs, and that it writes into the project', () => {
    // `--skipClean` and `--frozenKeys` are false by default: the output folder is emptied, and keys.ts is a source file (servicenow-sdk-cli-commands.md).
    const { description } = fluentToolManifest().find((t) => t.name === 'snow_fluent_build')!;
    expect(description).toContain('the ServiceNow SDK that the project has, or of the one installed for the user');
    expect(description).toContain('Writes into the project: it empties and fills the output folder, and can change src/fluent/generated/keys.ts.');
  });

  it('no description tells the model that npx runs', () => {
    expect(fluentToolManifest().filter((t) => /npx/.test(t.description)).map((t) => t.name)).toEqual([]);
  });
});

/**
 * ARC-09-C330 — a new project (application-development/servicenow-sdk/servicenow-sdk-cli-commands.md, `init`).
 *
 * The tool gave the SDK `--name` and `--directory`, which it does not know and ignores. So the SDK asked for every name in a
 * terminal that is not there, in the folder of the server, until the time was over.
 */
describe('ARC-09-C330 — a new project', () => {
  const FOUR = { name: 'Example App', package_name: 'example-app', scope_name: 'x_snc_example', template: 'base' };
  // A name of its own: the two scans for fixture repositories read an array that begins with that word as a command of git.
  const COMMAND = 'init';
  const OPTIONS = [COMMAND, '--appName=Example App', '--packageName=example-app', '--scopeName=x_snc_example', '--template=base'];
  // `wx`: never over a file that stands. The folder of the server is this package, with a package.json of its own.
  const project = (dir: string) => writeFileSync(join(dir, 'package.json'), '{}', { flag: 'wx' });
  let folder = '';
  let runs: Array<{ args: string[]; cwd: string; timeout: number }> = [];
  const sdk = (said: { stdout: string; stderr: string } = { stdout: 'done', stderr: '' }, creates = true) => machine(installed(NAMES), {
    start: async (_file: string, args: string[], { cwd, timeout }: { cwd: string; timeout: number }) => { runs.push({ args, cwd, timeout }); if (creates) project(cwd); return said; },
  });
  beforeEach(() => { runs = []; folder = join(prefix, 'new app'); mkdirSync(folder); });

  it('is created in `directory` by the installed SDK, with the options that the SDK knows', async () => {
    install(globalRoot(), NAMES, `require('node:fs').writeFileSync('package.json', '{}', { flag: 'wx' });\n${ECHO}`);
    const result = await call('snow_fluent_init', { ...FOUR, directory: folder });
    expect(result.action).toBe('project_initialized');
    expect(JSON.parse(result.output)).toEqual(OPTIONS);
    expect(existsSync(join(folder, 'package.json'))).toBe(true);
  });

  it('a name that looks like an option stays the name', async () => {
    await call('snow_fluent_init', { ...FOUR, name: '--from', directory: folder }, sdk());
    expect(runs).toEqual([{ args: [COMMAND, '--appName=--from', ...OPTIONS.slice(2)], cwd: folder, timeout: 60_000 }]);
  });

  it.each([
    ['nothing is given', {}, 'name, package_name, scope_name, template',
      '"Name of ServiceNow Application", "NPM package name", "Scope name", "Select a template"'],
    ['only the name is given', { name: 'Example App' }, 'package_name, scope_name, template', '"NPM package name", "Scope name", "Select a template"'],
    ['the template is empty', { ...FOUR, template: ' ' }, 'template', '"Select a template"'],
  ])('when %s, one refusal names all that is missing and what the SDK would ask', async (_what, given, missing, questions) => {
    const error = await refusal('snow_fluent_init', { ...given, directory: folder }, sdk());
    expect(error.code).toBe('INVALID_REQUEST');
    expect(error.message).toBe(`Missing: ${missing}. The SDK would ask for this in a terminal (${questions}), and a tool cannot answer. Nothing was started.`);
    expect(runs).toEqual([]);
  });

  // Whether the SDK writes over a file that is there is not known: the pages start from a directory that was made for the application (create-application-now-sdk.md, step 1).
  it.each(['package.json', 'now.config.json', 'README.md', '.gitignore'])('a folder with a %s is not empty, and nothing is started', async (file) => {
    writeFileSync(join(folder, file), '{}');
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, sdk());
    expect(error.code).toBe('INVALID_REQUEST');
    expect(error.message).toBe(`The folder is not empty (${file}), and init runs only in an empty one. Give the full path of an empty folder in \`directory\`. Nothing was started.`);
    expect(runs).toEqual([]);
  });

  it('three names are enough to say what is there', async () => {
    for (const file of ['d', 'b', 'a', 'c']) writeFileSync(join(folder, file), '');
    expect((await refusal('snow_fluent_init', { ...FOUR, directory: folder }, sdk())).message).toMatch(/^The folder is not empty \(a, b, c, …\), /);
  });

  it('a new repository and a folder that the Finder has opened are empty', async () => {
    mkdirSync(join(folder, '.git'));
    writeFileSync(join(folder, '.DS_Store'), '');
    expect((await call('snow_fluent_init', { ...FOUR, directory: folder }, sdk())).action).toBe('project_initialized');
  });

  it('without `directory` it is the folder of the server, and the same rule holds', async () => {
    expect(existsSync(resolve('package.json'))).toBe(true);
    expect((await refusal('snow_fluent_init', FOUR, sdk())).message).toMatch(/^The folder is not empty \(/);
    expect(runs).toEqual([]);
  });

  it('a folder that is not there is not created', async () => {
    writeFileSync(join(prefix, 'a file'), '');
    for (const directory of [join(prefix, 'not there'), join(prefix, 'a file')]) {
      const error = await refusal('snow_fluent_init', { ...FOUR, directory }, sdk());
      expect(error.code).toBe('INVALID_REQUEST');
      expect(error.message).toContain('There is no folder at `directory`');
    }
    expect(existsSync(join(prefix, 'not there'))).toBe(false);
    expect(runs).toEqual([]);
  });

  it('a question that the SDK asks all the same meets an end of the input, not a wait until the time is over', async () => {
    // It ends itself after 3 seconds, so that a run without the repair is red at once and leaves nothing behind.
    install(globalRoot(), NAMES, "process.stdin.on('end', () => process.exit(4)).resume();\nsetTimeout(() => process.exit(9), 3000);\n");
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, undefined);
    expect(error.message).toBe('now-sdk error: it ended with exit code 4');
  });

  it('without the SDK it says how to install it', async () => {
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, machine({ installed: false }));
    expect(error.code).toBe('FLUENT_NOT_INSTALLED');
    expect(started).toEqual([]);
  });

  const LEFT = 'The run left a part of a project in the folder; empty the folder before you try again.';

  it('a run that was cut off says what it left; the next one is refused for that, and goes on in the emptied folder', async () => {
    const again = () => call('snow_fluent_init', { ...FOUR, directory: folder }, sdk());
    const start = async (_file: string, _args: string[], { cwd }: { cwd: string }) => {
      project(cwd);
      throw Object.assign(new Error('failed'), { stdout: '[now-sdk] Bootstrapping...\n', stderr: '', killed: true, code: null, signal: 'SIGTERM' });
    };
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, machine(installed(NAMES), { start }));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toBe(`now-sdk error: it did not finish within 60 seconds\n[now-sdk] Bootstrapping...\n${LEFT}`);
    await expect(again()).rejects.toThrow('The folder is not empty (package.json)');
    expect(runs).toEqual([]);
    // Nothing was deleted: that is for the user.
    expect(readFileSync(join(folder, 'package.json'), 'utf8')).toBe('{}');
    rmSync(join(folder, 'package.json'));
    expect((await again()).action).toBe('project_initialized');
    await expect(again(), 'a second one, after one that worked').rejects.toThrow('The folder is not empty (package.json)');
    expect(runs).toHaveLength(1);
  });

  // `init` of the SDK catches a refused name, writes it as an error and ends with exit code 0 (4.15.0, dist/command/init/index.js).
  const REFUSED = '[now-sdk] Bootstrapping a new ServiceNow application project with SDK 4.15.0...\n[now-sdk] ERROR: scopeName cannot end in an underscore';
  it.each([
    ['an error and no project', { stdout: `${REFUSED}\n`, stderr: '' }, false, `now-sdk error: ${REFUSED}`],
    ['an error after a part of the project', { stdout: `${REFUSED}\n`, stderr: '' }, true, `now-sdk error: ${REFUSED}\n${LEFT}`],
    ['no word and no project', { stdout: '', stderr: '' }, false, 'now-sdk error: it ended without an error and created no project'],
  ])('exit code 0 with %s is not a new project', async (_what, said, creates, message) => {
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, sdk(said, creates));
    expect(error.code).toBe('FLUENT_ERROR');
    expect(error.message).toBe(message);
  });

  // The SDK writes full paths, and a tool's error is kept in the session's file: the folder of the account is shortened wherever it stands.
  // A made-up home: on Windows the temporary folder lies in the real one, which is shortened too. The cases of the mask itself are in paths.test.ts.
  it('the lines of the SDK stand in the error without the folder of the user\'s account, and in the answer as they are', async () => {
    const home = process.platform === 'win32' ? 'C:\\Users\\example' : '/home/example';
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const said = (at: string) => `[now-sdk] ERROR: ${[at, 'new app', 'now.config.json'].join(sep)} cannot be written`;
    const error = await refusal('snow_fluent_init', { ...FOUR, directory: folder }, sdk({ stdout: said(home), stderr: '' }, false));
    expect(error.message).toBe(`now-sdk error: ${said('~')}`);
    const start = async () => ({ stdout: said(home), stderr: '' });
    expect((await call('snow_fluent_build', { directory: folder }, machine(installed(NAMES), { start }))).output).toBe(said(home));
  });

  it('a proxy address with a password stands in no error and in no answer', async () => {
    const line = (user: string) => `[now-sdk] connect ECONNREFUSED http://${user}@proxy.example:8080/ and https://docs.example/a@b\n`;
    const [said, masked] = [line(['someone', 'secret'].join(':')), line('***')];
    const fails = async () => { throw Object.assign(new Error('failed'), { stdout: said, stderr: said, code: 1 }); };
    const error = await refusal('snow_fluent_build', { directory: folder }, machine(installed(NAMES), { start: fails }));
    expect(error.message).toBe(`now-sdk error: ${masked}${masked.trim()}`);
    const works = async () => ({ stdout: said, stderr: said });
    for (const [tool, args] of [['snow_fluent_explain', { topic: 'tables' }], ['snow_fluent_build', {}]] as const) {
      expect(await call(tool, args, machine(installed(NAMES), { start: works })), tool).toMatchObject({ output: masked, stderr: masked });
    }
    const made = await call('snow_fluent_init', { ...FOUR, directory: folder }, sdk({ stdout: said, stderr: said }));
    expect(made).toMatchObject({ output: masked, stderr: masked });
  });

  it('nor one with a slash in the password, which is found by the value of the variable', async () => {
    const word = ['Win', 'ter2026'].join('/');
    vi.stubEnv('HTTPS_PROXY', `http://joe:${word}@proxy.example:8080`);
    const said = `TypeError: Invalid URL\n  input: 'http://joe:${word}@proxy.example:8080'\n`;
    const masked = said.replace(`joe:${word}`, '***');
    const fails = async () => { throw Object.assign(new Error('failed'), { stdout: said, stderr: '', code: 1 }); };
    const error = await refusal('snow_fluent_build', { directory: folder }, machine(installed(NAMES), { start: fails }));
    expect(error.message).toBe(`now-sdk error: ${masked.trim()}`);
    const works = async () => ({ stdout: said, stderr: said });
    expect(await call('snow_fluent_build', {}, machine(installed(NAMES), { start: works }))).toMatchObject({ output: masked, stderr: masked });
  });

  it('a warning of the SDK is no error, and reaches the answer', async () => {
    const stdout = "[now-sdk] WARN: The scope name 'x_snc_example' does not start with your instance's vendor prefix 'x_1'.\n";
    const result = await call('snow_fluent_init', { ...FOUR, directory: folder }, sdk({ stdout, stderr: '' }));
    expect(result).toMatchObject({ action: 'project_initialized', output: stdout });
  });

  it('the model is told that the application is a scoped one, that the folder is empty, that all four are needed, and which templates there are', () => {
    const { description, inputSchema } = fluentToolManifest().find((t) => t.name === 'snow_fluent_init')!;
    expect(description).toMatch(/scoped application, in an empty folder that exists/);
    expect(inputSchema.required).toEqual(['name', 'package_name', 'scope_name', 'template']);
    expect((inputSchema.properties as Record<string, { enum?: string[] }>).template!.enum)
      .toEqual(['base', 'javascript.basic', 'javascript.react', 'typescript.basic', 'typescript.react']);
  });
});
