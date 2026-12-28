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
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reapServerChildren, removeTempDir, trackServerChild, trackTempDir } from '../helpers/server-child.js';
import { licensedEnv } from '../../../../tools/snowarch/tests/helpers/licence-hook/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(here, '../../dist/server.js');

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

/** Ports that nothing listens on: a call that gets through ends in a network error at once, and one that was refused does not. */
const refusing = (...labels: string[]) => ({
  version: 1, defaultInstance: labels[0],
  instances: Object.fromEntries(labels.map((label) => [label, entry('https://127.0.0.1:1')])),
});

function writeStore(store: object = STORE): void {
  const dir = join(checkout, '.local');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, 'instances.json');
  writeFileSync(p, JSON.stringify(store, null, 2), { mode: 0o600 });
  chmodSync(p, 0o600);
}

function env(): Record<string, string> {
  const clean = { ...process.env } as Record<string, string>;
  for (const k of ['SNOW_STORE', 'SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
    'SERVICENOW_BASIC_PASSWORD', 'SNOW_ENV_FILE']) delete clean[k];
  return licensedEnv({ ...clean, HOME: home, APPDATA: home, CLAUDE_PROJECT_DIR: checkout, SNOW_LOG_LEVEL: 'error' });
}

async function connect(): Promise<Client> {
  const client = new Client({ name: 'session-instance-test', version: '0' }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [SERVER], env: env(), stderr: 'ignore',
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
    writeStore(refusing('pdi', 'x'));
    const first = await connect();
    try {
      await call(first, 'snow_core_instance_switch', { name: 'x' });
      expect((await call(first, 'snow_core_capabilities_read')).instance).toBe('x');
      expect(texts(await first.callTool(ADD))[0]).not.toContain('INSTANCE_NOT_CONFIRMED');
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
      expect((await call(resumed, 'snow_core_capabilities_read')).instance).toBe('pdi');
      const sent = texts(await resumed.callTool(ADD))[0];
      expect(sent).not.toContain('INSTANCE_NOT_CONFIRMED');
      expect(sent).not.toContain('Nothing was sent');
    } finally {
      await resumed.close();
    }
  });

  it('a switch alone does not confirm it: the change waits for the read', async () => {
    writeStore(refusing('pdi', 'x'));
    const client = await connect();
    try {
      expect((await call(client, 'snow_core_instance_switch', { name: 'x' })).active_instance).toBe('x');
      expect(texts(await client.callTool(ADD))[0]).toContain('stands on "x"');
    } finally {
      await client.close();
    }
  });

  it('the first answer that comes from an instance names it, once', async () => {
    writeStore(refusing('pdi', 'x'));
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
    writeStore(refusing('pdi'));
    const client = await connect();
    try {
      for (const request of [READ, ADD]) {
        const answer = texts(await client.callTool(request));
        expect(answer).toHaveLength(1);
        expect(answer[0]).not.toContain('INSTANCE_NOT_CONFIRMED');
      }
    } finally {
      await client.close();
    }
  });
});
