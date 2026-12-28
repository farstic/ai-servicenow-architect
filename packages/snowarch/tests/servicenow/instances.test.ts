// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentCapabilities, unconfiguredRefusal } from '../../src/tools/status.js';
import { instanceManager } from '../../src/servicenow/instances.js';
import { NO_INSTANCE_MESSAGE } from '../../src/no-instance.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { trackTempDir } from '../helpers/server-child.js';

/**
 * ARC-07-C31 slice 3 — DERIVED, and named for the package that prints it.
 *
 * The lines asserted below leave the SERVER through `cliSpelling()` (`cli/tty.ts`), so the
 * expectation derives from the same source. A POSIX literal here is green on a mac and red on all
 * three Windows cells, which is this row's own "62 expectations" trap.
 */
const SERVER_CLI = cliSpelling();

/**
 * The precedence, end to end.
 *
 * What this replaces is worth recording: the previous version of this file opened with
 * "The wizard config takes precedence over env-only loading ... skip those cases if it
 * happens to exist on this machine" — a test that documented P-21 rather than failing on
 * it, and that skipped based on the developer's own home directory. There is one store
 * now, and nothing here depends on the machine it runs on.
 */
const KEYS = [
  'SNOW_STORE', 'CLAUDE_PROJECT_DIR', 'SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
  'SERVICENOW_BASIC_PASSWORD', 'SN_INSTANCE_ALPHA_URL', 'WRITE_ENABLED', 'SNOW_ENV_FILE',
  'SN_INSTANCE_ALPHA_ENVIRONMENT', 'SN_INSTANCE_ALPHA_PROD_WRITE_ACK', 'SN_INSTANCE_DEFAULT_ENVIRONMENT',
] as const;

let saved: Record<string, string | undefined>;
let tmp: string;

const STORE = {
  version: 1,
  defaultInstance: 'pdi',
  instances: {
    pdi: {
      url: 'https://dev12345.service-now.com',
      environment: 'pdi',
      auth: { method: 'basic', username: 'admin', password: 'secret' },
      preset: 'pdi-developer',
      flags: {
        WRITE_ENABLED: 'true', CMDB_WRITE_ENABLED: 'false', SCRIPTING_ENABLED: 'false',
        ATF_ENABLED: 'false', NOW_ASSIST_ENABLED: 'false', FLUENT_ENABLED: 'false',
      },
      toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
    },
  },
};

function writeStore(path: string, body: unknown = STORE, mode = 0o600): string {
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(body, null, 2), { mode });
  chmodSync(path, mode);
  return path;
}

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  tmp = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-inst-')));
  // Point the project store at an empty temp dir so the developer's real one is never read.
  process.env.CLAUDE_PROJECT_DIR = tmp;
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
  instanceManager.reload();
});

describe('criterion 1 - precedence', () => {
  it('SNOW_STORE is loaded and the project store is not', () => {
    const explicit = writeStore(join(tmp, 'explicit.json'));
    const project = JSON.parse(JSON.stringify(STORE));
    project.instances = { other: { ...STORE.instances.pdi } };
    writeStore(join(tmp, '.local', 'instances.json'), project);

    process.env.SNOW_STORE = explicit;
    const r = instanceManager.reload();
    expect(r.source).toBe('env');
    expect(r.loaded).toEqual(['pdi']);
    expect(instanceManager.listNames()).not.toContain('other');
  });

  it('an empty SNOW_STORE falls through to the project store', () => {
    writeStore(join(tmp, '.local', 'instances.json'));
    process.env.SNOW_STORE = '';
    const r = instanceManager.reload();
    expect(r.source).toBe('project');
    expect(r.loaded).toEqual(['pdi']);
  });

  it('with no store at all the source is none and nothing is loaded', () => {
    const r = instanceManager.reload();
    expect(r.source).toBe('none');
    expect(r.loaded).toEqual([]);
    expect(r.notes.join(' ')).toContain('missing');
  });

  it('SNOW_STORE pointing at a missing file is STORE_NOT_FOUND, with NO fallback', () => {
    // The ruling: an explicit override that is wrong must fail loudly. Falling back would
    // load a different instance than the one named, and nothing would say so.
    writeStore(join(tmp, '.local', 'instances.json'));
    process.env.SNOW_STORE = join(tmp, 'absent.json');
    const r = instanceManager.reload();
    expect(r.source).toBe('env');
    expect(r.loaded).toEqual([]);
    expect(r.configErrors[0].code).toBe('STORE_NOT_FOUND');
  });
});

describe('criterion 2 - env-defined instances win and say so', () => {
  it('the store is ignored and the note names it, masked', () => {
    writeStore(join(tmp, '.local', 'instances.json'));
    process.env.SERVICENOW_INSTANCE_URL = 'https://envtest.service-now.com';
    const r = instanceManager.reload();
    expect(r.source).toBe('env-instances');
    expect(r.loaded).toEqual(['default']);
    const note = r.notes.join(' ');
    expect(note).toContain('instance source: env');
    expect(note).toContain('store ignored:');
    expect(note).toContain('<checkout>');
    expect(instanceManager.getCurrentUrl()).toBe('https://envtest.service-now.com');
  });

  it('named SN_INSTANCE groups are loaded too', () => {
    process.env.SN_INSTANCE_ALPHA_URL = 'https://alpha.service-now.com';
    const r = instanceManager.reload();
    expect(r.source).toBe('env-instances');
    expect(r.loaded).toContain('alpha');
  });

  it('flags on the env path are byte-exact true', () => {
    process.env.SERVICENOW_INSTANCE_URL = 'https://envtest.service-now.com';
    process.env.WRITE_ENABLED = 'TRUE';
    instanceManager.reload();
    expect(instanceManager.getEntry('default')?.flags.WRITE_ENABLED).toBe('false');
    process.env.WRITE_ENABLED = 'true';
    instanceManager.reload();
    expect(instanceManager.getEntry('default')?.flags.WRITE_ENABLED).toBe('true');
  });
});

describe('ARC-09-C376 - an instance from variables', () => {
  it('an address that is not https is not loaded: every call would carry the password in clear', () => {
    writeStore(join(tmp, '.local', 'instances.json'));
    for (const url of ['http://dev12345.service-now.com', 'HTTP://dev12345.service-now.com/', 'dev12345.service-now.com']) {
      process.env.SERVICENOW_INSTANCE_URL = url;
      const r = instanceManager.reload();
      expect(r.loaded).toEqual([]);
      expect(r.notLoaded.map((n) => [n.label, n.code])).toEqual([['default', 'URL_NOT_HTTPS']]);
      expect(r.notLoaded[0].message).toContain('SERVICENOW_INSTANCE_URL');
      // The store is not read in its place: the session would stand on another instance.
      expect(instanceManager.loadedCount()).toBe(0);
    }
    delete process.env.SERVICENOW_INSTANCE_URL;
    process.env.SN_INSTANCE_ALPHA_URL = 'http://alpha.service-now.com';
    expect(instanceManager.reload().notLoaded[0].message).toContain('SN_INSTANCE_ALPHA_URL');
  });

  it.each([['http://dev12345.service-now.com', 'dev', 'URL_NOT_HTTPS'], ['https://acme.service-now.com', 'production', 'PROD_WRITE_NOT_ACKNOWLEDGED'],
    ['https://acme.service-now.com', 'staging', 'PROD_WRITE_NOT_ACKNOWLEDGED']])(
    'one that was refused is told as what it is, with the variable to correct: %s, %s', (url, word, code) => {
      Object.assign(process.env, { SN_INSTANCE_ALPHA_URL: url, SN_INSTANCE_ALPHA_ENVIRONMENT: word, WRITE_ENABLED: 'true' });
      const caps = currentCapabilities() as { mode: string; remedy: string; notLoaded: Array<{ label: string; code: string; message: string }> };
      expect(caps.mode).toBe('unconfigured');
      expect(caps.remedy).toContain('correct the variable');
      expect(caps.notLoaded.map((n) => [n.label, n.code])).toEqual([['alpha', code]]);
      const refusal = unconfiguredRefusal(instanceManager.getReport());
      expect(refusal.code).toBe(code);
      expect(refusal.message).toContain(caps.notLoaded[0].message);
      expect(refusal.message).toMatch(/SN_INSTANCE_ALPHA_/);
      expect(refusal.message).not.toMatch(/No ServiceNow instance is configured|set-preset/);
      if (code === 'PROD_WRITE_NOT_ACKNOWLEDGED') expect(refusal.message).toContain('SN_INSTANCE_ALPHA_PROD_WRITE_ACK=true');
    });

  it('an address with a user name or a password is not loaded, and is not told', () => {
    const secret = ['Win', 'ter2026'].join('/');
    for (const url of [`https://admin:${secret}@dev12345.service-now.com`, 'https://admin@dev12345.service-now.com', `http://admin:12${secret}@dev12345.service-now.com`]) {
      process.env.SN_INSTANCE_ALPHA_URL = url;
      const r = instanceManager.reload();
      expect(r.loaded).toEqual([]);
      expect(r.notLoaded.map((n) => n.code)).toEqual(['URL_HAS_CREDENTIALS']);
      expect(r.notLoaded[0].message).toContain('SN_INSTANCE_ALPHA_URL');
      const told = JSON.stringify([r, instanceManager.listAll(), currentCapabilities(), unconfiguredRefusal(instanceManager.getReport())]);
      expect(told.includes('admin') || told.includes(secret)).toBe(false);
    }
  });

  it('and one in the store is not loaded either, while the others are', () => {
    const two = JSON.parse(JSON.stringify(STORE));
    const word = ['Win', 'ter2026'].join('');
    two.instances.acme = { ...two.instances.pdi, url: `https://admin:${word}@acme.service-now.com` };
    writeStore(join(tmp, '.local', 'instances.json'), two);
    const r = instanceManager.reload();
    expect(r.loaded).toEqual(['pdi']);
    expect(r.notLoaded.map((n) => [n.label, n.code])).toEqual([['acme', 'URL_HAS_CREDENTIALS']]);
    expect(JSON.stringify(r).includes(word)).toBe(false);
  });

  it('an https address loads as it did, with a slash at the end or a path too', () => {
    for (const url of ['https://dev12345.service-now.com/', 'HTTPS://dev12345.service-now.com', 'https://dev12345.service-now.com/x']) {
      process.env.SERVICENOW_INSTANCE_URL = url;
      expect(instanceManager.reload().loaded).toEqual(['default']);
    }
  });

  it('a word for the environment that nobody knows counts as production, and one warning names the variable', () => {
    process.env.SN_INSTANCE_ALPHA_URL = 'https://alpha.service-now.com';
    for (const word of ['production', 'live', 'prd']) {
      process.env.SN_INSTANCE_ALPHA_ENVIRONMENT = word;
      delete process.env.WRITE_ENABLED;
      let r = instanceManager.reload();
      expect(instanceManager.getEntry('alpha')?.environment).toBe('prod');
      expect(r.warnings.filter((w) => w.includes('SN_INSTANCE_ALPHA_ENVIRONMENT'))).toHaveLength(1);

      process.env.WRITE_ENABLED = 'true';
      r = instanceManager.reload();
      expect(r.notLoaded.map((n) => n.code)).toEqual(['PROD_WRITE_NOT_ACKNOWLEDGED']);
      expect(r.warnings.join(' ')).toContain('SN_INSTANCE_ALPHA_PROD_WRITE_ACK');
      process.env.SN_INSTANCE_ALPHA_PROD_WRITE_ACK = 'true';
      expect(instanceManager.reload().loaded).toEqual(['alpha']);
      delete process.env.SN_INSTANCE_ALPHA_PROD_WRITE_ACK;
    }
  });

  it('a known word counts in any case, and nothing is said', () => {
    process.env.SN_INSTANCE_ALPHA_URL = 'https://alpha.service-now.com';
    for (const [word, is] of [['PROD', 'prod'], [' Prod ', 'prod'], ['Test', 'test'], ['pdi', 'pdi'], ['dev', 'dev']]) {
      process.env.SN_INSTANCE_ALPHA_ENVIRONMENT = word;
      expect(instanceManager.reload().warnings).toEqual([]);
      expect(instanceManager.getEntry('alpha')?.environment).toBe(is);
    }
  });

  it('no word stays dev, with one warning when a switch is on and the host is not a personal developer instance', () => {
    process.env.WRITE_ENABLED = 'true';
    process.env.SERVICENOW_INSTANCE_URL = 'https://acme.service-now.com';
    const r = instanceManager.reload();
    expect(instanceManager.getEntry('default')?.environment).toBe('dev');
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('SN_INSTANCE_DEFAULT_ENVIRONMENT');

    process.env.SERVICENOW_INSTANCE_URL = 'https://dev12345.service-now.com';
    expect(instanceManager.reload().warnings).toEqual([]);
    process.env.SERVICENOW_INSTANCE_URL = 'https://acme.service-now.com';
    delete process.env.WRITE_ENABLED;
    expect(instanceManager.reload().warnings).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('a file of variables that others can read is told, and is read all the same (skipped on Windows: modes are ACL-inherited)', () => {
    const file = join(tmp, 'my.env');
    writeFileSync(file, '');
    process.env.SNOW_ENV_FILE = file;
    process.env.SERVICENOW_INSTANCE_URL = 'https://dev12345.service-now.com';
    chmodSync(file, 0o644);
    const r = instanceManager.reload();
    expect(r.loaded).toEqual(['default']);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/SNOW_ENV_FILE.*0644.*chmod 600 my\.env/);
    expect(r.warnings[0]).not.toContain(tmp);
    chmodSync(file, 0o600);
    expect(instanceManager.reload().warnings).toEqual([]);
    process.env.SNOW_ENV_FILE = join(tmp, 'absent.env');
    expect(instanceManager.reload().warnings).toEqual([]);
  });
});

describe('criterion 3 - file mode', () => {
  it.skipIf(process.platform === 'win32')(
    'POSIX: a 0644 store is refused with STORE_PERMISSIONS_TOO_OPEN and a chmod 600 remedy (skipped on Windows: modes are ACL-inherited)',
    () => {
      writeStore(join(tmp, '.local', 'instances.json'), STORE, 0o644);
      const r = instanceManager.reload();
      expect(r.loaded).toEqual([]);
      expect(r.configErrors[0].code).toBe('STORE_PERMISSIONS_TOO_OPEN');
      expect(r.configErrors[0].message).toContain('chmod 600');
    },
  );

  it.skipIf(process.platform !== 'win32')(
    'Windows: the same file loads, because the mode check is skipped',
    () => {
      writeStore(join(tmp, '.local', 'instances.json'), STORE, 0o644);
      const r = instanceManager.reload();
      expect(r.loaded).toEqual(['pdi']);
      expect(r.configErrors).toEqual([]);
    },
  );
});

describe('criterion 4 - a refused store loads nothing', () => {
  it('a boolean flag refuses the whole store with the field named', () => {
    const bad = JSON.parse(JSON.stringify(STORE));
    bad.instances.pdi.flags.WRITE_ENABLED = true;
    writeStore(join(tmp, '.local', 'instances.json'), bad);
    const r = instanceManager.reload();
    expect(r.loaded).toEqual([]);
    expect(r.configErrors[0].code).toBe('STORE_SCHEMA_INVALID');
    expect(r.configErrors[0].message).toContain('instances.pdi.flags.WRITE_ENABLED');
  });
});

describe('the store carries the metadata the flag gate (S03) will need', () => {
  it('preset, environment, flags, maxRecords and prodWriteAck all arrive', () => {
    writeStore(join(tmp, '.local', 'instances.json'));
    instanceManager.reload();
    const e = instanceManager.getEntry('pdi');
    expect(e?.preset).toBe('pdi-developer');
    expect(e?.environment).toBe('pdi');
    expect(e?.maxRecords).toBe(100);
    expect(e?.prodWriteAck).toBe(false);
    expect(e?.flags.WRITE_ENABLED).toBe('true');
  });

  it('getClient names the remedy when nothing is configured', () => {
    instanceManager.reload();
    // ARC-08-C7 — the remedy is `mode live` now, and it comes from the one definition.
    expect(() => instanceManager.getClient()).toThrow(NO_INSTANCE_MESSAGE(SERVER_CLI));
  });
});
