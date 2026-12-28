// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C245 — which instance a session is on, across the read that comes before every write, and across a resume.
 *
 * Driven through the built server by a real MCP client, as a session drives it. In one process a switch has to hold
 * through `snow_core_capabilities_read`, the §2.0 pre-flight read, which reloads the store and used to put the
 * session back on the store's default. A resumed session is a NEW process, and it starts on the store's default:
 * the read says so, which is what the write question then quotes. A previous process's switch is not known to it,
 * and nothing claims otherwise.
 *
 * ARC-09-C375: a "write approved" to a question that stood open over that restart went to the store's default. A new process
 * with several instances therefore refuses the first change until its capabilities have been read, and its first answer names the instance.
 */
import { describe, expect, it, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';
import { reapServerChildren, removeTempDir, trackServerChild, trackTempDir } from '../helpers/server-child.js';
import { licensedEnv } from '../../../../tools/snowarch/tests/helpers/licence-hook/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(here, '../../dist/server.js');

/** Stands in for two instances: `pdi` is asked as 127.0.0.1, `x` as localhost, and `seen` says which of them got what. */
let fixture: Server;
let port: number;
let caDir: string;
let seen: string[] = [];
const wrote = (): string[] => seen.filter((s) => s.startsWith('POST'));

beforeAll(async () => {
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    notAfterDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), keySize: 2048,
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }],
  });
  caDir = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-session-ca-')));
  writeFileSync(join(caDir, 'ca.pem'), pems.cert);
  fixture = createServer({ key: pems.private, cert: pems.cert }, (req, res) => {
    req.resume().on('end', () => {
      seen.push(`${req.method} ${String(req.headers.host).startsWith('127.') ? 'pdi' : 'x'}`);
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result: req.method === 'POST' ? { sys_id: 'c'.repeat(32), short_description: 'x' } : [] }));
    });
  });
  await new Promise<void>((ok) => fixture.listen(0, '127.0.0.1', ok));
  port = (fixture.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((ok) => fixture.close(() => ok()));
  removeTempDir(caDir);
});

let base: string;
let checkout: string;
let home: string;

const entry = (url: string) => ({
  url, environment: 'pdi',
  auth: { method: 'basic', username: 'fixture.user', password: 'Fixture-Secret-1' },
  preset: 'pdi-developer', toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
});
const STORE = {
  version: 1,
  defaultInstance: 'pdi',
  instances: { pdi: entry('https://fixture.example'), x: entry('https://x.fixture.example') },
};

const reachable = (...labels: string[]) => ({
  version: 1, defaultInstance: labels[0],
  instances: Object.fromEntries(labels.map((label) => [label, entry(`https://${label === 'pdi' ? '127.0.0.1' : 'localhost'}:${port}`)])),
});

function writeStore(store: object | string = STORE): void {
  const dir = join(checkout, '.local');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, 'instances.json');
  writeFileSync(p, typeof store === 'string' ? store : JSON.stringify(store, null, 2), { mode: 0o600 });
  chmodSync(p, 0o600);
}

function env(): Record<string, string> {
  const clean = { ...process.env } as Record<string, string>;
  for (const k of ['SNOW_STORE', 'SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
    'SERVICENOW_BASIC_PASSWORD', 'SNOW_ENV_FILE',
    // The fixture is on loopback, which an ambient proxy does not reach.
    'HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete clean[k];
  return licensedEnv({ ...clean, HOME: home, APPDATA: home, CLAUDE_PROJECT_DIR: checkout, SNOW_LOG_LEVEL: 'error', SNOW_AUDIT_FILE: 'off',
    NODE_EXTRA_CA_CERTS: join(caDir, 'ca.pem'), NO_PROXY: '127.0.0.1,localhost', MAX_RETRIES: '0', REQUEST_TIMEOUT_MS: '5000' });
}

async function connect(more: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: 'session-instance-test', version: '0' }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [SERVER], env: { ...env(), ...more }, stderr: 'ignore',
  });
  await client.connect(transport);
  // After `connect`: the transport spawns the child there, and until it does its `pid` is null.
  trackServerChild(transport);
  return client;
}

const json = (r: unknown): Record<string, unknown> =>
  JSON.parse((r as { content: Array<{ text: string }> }).content[0].text);
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  json(await client.callTool({ name, arguments: args }));

const texts = (r: unknown): string[] => (r as { content: Array<{ text: string }> }).content.map((c) => c.text);
const ADD = { name: 'snow_core_record_add', arguments: { table: 'incident', fields: { short_description: 'x' } } };
const READ = { name: 'snow_core_records_query', arguments: { table: 'incident' } };

beforeEach(() => {
  seen = [];
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-session-')));
  home = join(base, 'home');
  checkout = join(base, 'volume', 'repo');   // outside HOME, per the S02 lesson
  mkdirSync(home, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  writeStore();
});

afterEach(async () => {
  try {
    await reapServerChildren();
  } finally {
    removeTempDir(base);
  }
});

describe('ARC-09-C245 — the instance a session is on', () => {
  it('a switch holds through the pre-flight read; a resumed session starts on the store default', async () => {
    const first = await connect();
    try {
      expect((await call(first, 'snow_core_instance_switch', { name: 'x' })).active_instance).toBe('x');
      const caps = await call(first, 'snow_core_capabilities_read');
      expect(caps.instance).toBe('x');
      expect(caps.instanceChanged).toBeUndefined();
    } finally {
      await first.close();
    }

    // The resume: a new server process. It knows nothing of the first one's switch, and says where it is.
    const resumed = await connect();
    try {
      const caps = await call(resumed, 'snow_core_capabilities_read');
      expect(caps.instance).toBe('pdi');
      expect(caps.instanceChanged).toBeUndefined();
    } finally {
      await resumed.close();
    }
  });
});

describe('ARC-09-C375 — a change does not go to another instance than the approved one after a restart', () => {
  const REFUSED = /stands on "pdi".*Nothing was sent.*snow_core_capabilities_read.*\(Code: INSTANCE_NOT_CONFIRMED\)/s;

  it('the answer to a question that stood open over the restart is refused, and the new process says where it is', async () => {
    writeStore(reachable('pdi', 'x'));
    const first = await connect();
    try {
      await call(first, 'snow_core_instance_switch', { name: 'x' });
      expect((await call(first, 'snow_core_capabilities_read')).instance).toBe('x');
      expect((await first.callTool(ADD)).isError).toBeFalsy();
      expect(wrote()).toEqual(['POST x']);
    } finally {
      await first.close();
    }

    const resumed = await connect();
    try {
      for (let i = 0; i < 2; i += 1) {
        const refusal = await resumed.callTool(ADD);
        expect(refusal.isError).toBe(true);
        expect(texts(refusal)[0]).toMatch(REFUSED);
      }
      expect(wrote()).toEqual(['POST x']);
      expect((await call(resumed, 'snow_core_capabilities_read')).instance).toBe('pdi');
      expect((await resumed.callTool(ADD)).isError).toBeFalsy();
      expect(wrote()).toEqual(['POST x', 'POST pdi']);
    } finally {
      await resumed.close();
    }
  });

  it('a switch alone does not confirm it: the change waits for the read', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect();
    try {
      expect((await call(client, 'snow_core_instance_switch', { name: 'x' })).active_instance).toBe('x');
      expect(texts(await client.callTool(ADD))[0]).toContain('stands on "x"');
    } finally {
      await client.close();
    }
  });

  it('the first answer that comes from an instance names it, once', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect();
    try {
      const named = (r: unknown) => texts(r).slice(1).filter((t) => t.includes('"pdi"')).length;
      expect(named(await client.callTool(READ))).toBe(1);
      expect(named(await client.callTool(READ))).toBe(0);
    } finally {
      await client.close();
    }
  });

  it('(control) with one instance nothing is refused and nothing is added', async () => {
    writeStore(reachable('pdi'));
    const client = await connect();
    try {
      for (const request of [READ, ADD]) {
        const answer = texts(await client.callTool(request));
        expect(answer).toHaveLength(1);
      }
      expect(wrote()).toEqual(['POST pdi']);
    } finally {
      await client.close();
    }
  });

  /** Two instances from variables: `acme` is asked as localhost and `lab` as 127.0.0.1. */
  const variables = (acme: Record<string, string>): Record<string, string> => {
    const signIn = { USERNAME: 'fixture.user', PASSWORD: 'Fixture-Secret-1' };
    const of = (label: string, values: Record<string, string>) =>
      Object.fromEntries(Object.entries({ ...signIn, ...values }).map(([k, v]) => [`SN_INSTANCE_${label}_${k}`, v]));
    return { WRITE_ENABLED: 'true', ...of('ACME', { URL: `https://localhost:${port}`, ENVIRONMENT: 'dev', ...acme }),
      ...of('LAB', { URL: `https://127.0.0.1:${port}`, ENVIRONMENT: 'pdi' }) };
  };

  it.each([['PROD_WRITE_NOT_ACKNOWLEDGED', { ENVIRONMENT: 'production' }], ['URL_NOT_HTTPS', { URL: 'http://acme.example' }]])(
    'one of two instances did not load (%s): the other one gets no change before the read, and both are named', async (code, acme) => {
      const client = await connect(variables(acme as Record<string, string>));
      try {
        const refusal = await client.callTool(ADD);
        expect(refusal.isError).toBe(true);
        expect(texts(refusal)[0]).toMatch(/stands on "lab".*Nothing was sent.*\(Code: INSTANCE_NOT_CONFIRMED\)/s);
        expect(texts(refusal)[0]).toContain(`"acme" (${code})`);
        expect(wrote()).toEqual([]);
        const notice = texts(await client.callTool(READ)).slice(1).join(' ');
        expect(notice).toContain('"lab"');
        expect(notice).toContain(`"acme" (${code})`);
        expect(await call(client, 'snow_core_capabilities_read')).toMatchObject({ instance: 'lab', notLoaded: [{ label: 'acme', code }] });
        expect((await client.callTool(ADD)).isError).toBeFalsy();
        expect(wrote()).toEqual(['POST pdi']);
      } finally {
        await client.close();
      }
    });

  it('no instance from variables loaded: the answer has the reason, and not that none is configured', async () => {
    const client = await connect({ ...variables({ ENVIRONMENT: 'production' }), SN_INSTANCE_LAB_URL: '' });
    try {
      const refusal = texts(await client.callTool(ADD))[0]!;
      expect(refusal).toContain('SN_INSTANCE_ACME_PROD_WRITE_ACK=true');
      expect(refusal).toContain('Correct the variable');
      expect(refusal).toContain('(Code: PROD_WRITE_NOT_ACKNOWLEDGED)');
      expect(refusal).not.toMatch(/No ServiceNow instance is configured|set-preset/);
      await expect(client.readResource({ uri: 'servicenow://open-changes' })).rejects.toThrow(/SN_INSTANCE_ACME_PROD_WRITE_ACK/);
    } finally {
      await client.close();
    }
  });

  it('a package of tools has the read that lifts the refusal', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect({ MCP_TOOL_PACKAGE: 'service_desk' });
    const add = { name: 'snow_inc_incident_add', arguments: { short_description: 'x' } };
    try {
      expect(texts(await client.callTool(add))[0]).toMatch(REFUSED);
      expect((await client.listTools()).tools.map((t) => t.name)).toContain('snow_core_capabilities_read');
      expect((await call(client, 'snow_core_capabilities_read')).instance).toBe('pdi');
      expect((await client.callTool(add)).isError).toBeFalsy();
      expect(wrote()).toEqual(['POST pdi']);
    } finally {
      await client.close();
    }
  });

  it('an answer that is an error names the instance too', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect();
    try {
      const answer = await client.callTool({ name: 'snow_inc_incident_read', arguments: { number_or_sysid: 'INC0012345' } });
      expect(answer.isError).toBe(true);
      expect(texts(answer)[0]).toContain('INC0012345');
      expect(texts(answer).slice(1).join(' ')).toContain('"pdi"');
    } finally {
      await client.close();
    }
  });

  it('a call that this server refuses itself names no instance, and the first answer with data does', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect();
    try {
      const refused = await client.callTool({ ...READ, arguments: { nobody_declared_this: 1 } });
      expect(texts(refused)).toHaveLength(1);
      expect(texts(refused)[0]).toContain('(Code: INVALID_REQUEST)');
      expect(texts(await client.callTool(READ)).slice(1).join(' ')).toContain('"pdi"');
    } finally {
      await client.close();
    }
  });

  it('a store that did not load and is right again: the refusal says which read goes on', async () => {
    writeStore('{ "version": 1, ');
    const client = await connect();
    try {
      const refusal = texts(await client.callTool(READ))[0]!;
      expect(refusal).toContain('(Code: STORE_UNREADABLE)');
      expect(refusal).toContain('When that is repaired, call snow_core_capabilities_read');
      writeStore(reachable('pdi'));
      expect((await call(client, 'snow_core_capabilities_read')).instance).toBe('pdi');
      expect((await client.callTool(READ)).isError).toBeFalsy();
    } finally {
      await client.close();
    }
  });

  it.skipIf(process.platform === 'win32')('a store that others can read is said to be that, and not that none is configured', async () => {
    writeStore(reachable('pdi'));
    chmodSync(join(checkout, '.local', 'instances.json'), 0o644);
    const client = await connect();
    try {
      const refusal = texts(await client.callTool(READ))[0]!;
      expect(refusal).not.toContain('No ServiceNow instance is configured');
      expect(refusal).toContain('chmod 600');
      expect(refusal).toContain('snow_core_capabilities_read');
    } finally {
      await client.close();
    }
  });

  it('a resource that reads from the instance names it, and one that does not says nothing', async () => {
    writeStore(reachable('pdi', 'x'));
    const client = await connect();
    try {
      expect((await client.readResource({ uri: 'servicenow://query-syntax' })).contents).toHaveLength(1);
      const { contents } = await client.readResource({ uri: 'servicenow://open-changes' });
      expect(contents).toHaveLength(2);
      expect((contents[1] as { text: string }).text).toContain('"pdi"');
      expect((await client.readResource({ uri: 'servicenow://open-changes' })).contents).toHaveLength(1);
    } finally {
      await client.close();
    }
  });
});

describe('ARC-09-C374 — a change is judged by the store as it is now', () => {
  const connected = async (...labels: string[]): Promise<Client> => {
    writeStore(reachable(...labels));
    const client = await connect();
    await call(client, 'snow_core_capabilities_read');
    return client;
  };

  it('a permission that was taken back in the terminal holds for the next change, without a read in between', async () => {
    const client = await connected('pdi');
    try {
      expect((await client.callTool(ADD)).isError).toBeFalsy();
      const store = reachable('pdi');
      store.instances.pdi!.preset = 'read-only';
      writeStore(store);
      const refusal = await client.callTool(ADD);
      expect(refusal.isError).toBe(true);
      expect(texts(refusal)[0]).toContain('(Code: WRITE_NOT_ENABLED)');
      expect(wrote()).toEqual(['POST pdi']);
    } finally {
      await client.close();
    }
  });

  it.each([[ADD], [{ name: 'snow_core_instance_switch', arguments: { name: 'pdi' } }]])(
    'its instance is gone from the store: nothing is sent, and the change does not go to the one that is left', async (request) => {
      const client = await connected('pdi', 'x');
      try {
        await call(client, 'snow_core_instance_switch', { name: 'x' });
        writeStore(reachable('pdi'));
        const refusal = await client.callTool(request);
        expect(refusal.isError).toBe(true);
        expect(texts(refusal)[0]).toMatch(/"x".*no longer in the store.*Nothing was sent.*"pdi".*\(Code: INSTANCE_NOT_LOADED\)/s);
        // The same call again, as a client that only tries once more would send it.
        expect(texts(await client.callTool(ADD))[0]).toContain('(Code: INSTANCE_NOT_CONFIRMED)');
        expect(wrote()).toEqual([]);
        expect((await call(client, 'snow_core_capabilities_read')).instance).toBe('pdi');
        expect((await client.callTool(ADD)).isError).toBeFalsy();
        expect(wrote()).toEqual(['POST pdi']);
      } finally {
        await client.close();
      }
    });

  it('the store cannot be read at the moment of the change: the session comes back to its instance, and the approval is void', async () => {
    const client = await connected('pdi', 'x');
    try {
      await call(client, 'snow_core_instance_switch', { name: 'x' });
      expect((await call(client, 'snow_core_capabilities_read')).instance).toBe('x');
      writeStore('{ "version": 1, ');
      const refusal = await client.callTool(ADD);
      expect(refusal.isError).toBe(true);
      expect(texts(refusal)[0]).toMatch(/"x".*STORE_UNREADABLE.*Nothing was sent.*approval.*does not hold.*\(Code: INSTANCE_NOT_LOADED\)/s);
      expect(texts(refusal)[0]).not.toContain('no longer in the store');
      expect((await call(client, 'snow_core_capabilities_read')).instanceChanged).toMatchObject({ from: 'x', to: null });

      writeStore(reachable('pdi', 'x'));
      await call(client, 'snow_core_instances_reload');
      expect(texts(await client.callTool(ADD))[0]).toMatch(/stands on "x".*\(Code: INSTANCE_NOT_CONFIRMED\)/s);
      expect(wrote()).toEqual([]);
      expect((await call(client, 'snow_core_capabilities_read')).instance).toBe('x');
      expect((await client.callTool(ADD)).isError).toBeFalsy();
      expect(wrote()).toEqual(['POST x']);
    } finally {
      await client.close();
    }
  });

  it('and where its instance is gone after the repair, the read says that it is another one', async () => {
    const client = await connected('pdi', 'x');
    try {
      await call(client, 'snow_core_instance_switch', { name: 'x' });
      writeStore('{ "version": 1, ');
      expect((await client.callTool(ADD)).isError).toBe(true);
      writeStore(reachable('pdi'));
      const caps = await call(client, 'snow_core_capabilities_read');
      expect(caps.instance).toBe('pdi');
      expect(caps.instanceChanged).toEqual({ from: 'x', to: 'pdi', reason: 'no longer in the store' });
      expect(wrote()).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it('another address under the same label is another instance', async () => {
    const client = await connected('pdi');
    const moved = reachable('pdi');
    moved.instances.pdi = entry(`https://localhost:${port}`);
    try {
      writeStore(moved);
      const refusal = await client.callTool(ADD);
      expect(refusal.isError).toBe(true);
      expect(texts(refusal)[0]).toMatch(/"pdi".*its address in the store is another one now.*Nothing was sent.*\(Code: INSTANCE_NOT_LOADED\)/s);
      expect(texts(await client.callTool(ADD))[0]).toContain('(Code: INSTANCE_NOT_CONFIRMED)');
      expect(wrote()).toEqual([]);
      expect((await call(client, 'snow_core_capabilities_read')).url).toBe(`https://localhost:${port}`);
      expect((await client.callTool(ADD)).isError).toBeFalsy();
      expect(wrote()).toEqual(['POST x']);

      writeStore(reachable('pdi'));
      expect((await call(client, 'snow_core_capabilities_read')).instanceChanged)
        .toEqual({ from: 'pdi', to: 'pdi', reason: 'its address in the store is another one now' });
    } finally {
      await client.close();
    }
  });
});
