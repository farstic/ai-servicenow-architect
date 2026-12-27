// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';

import { describeProbes } from '../../src/doctor/probes-binding.js';
import { readResource } from '../../src/resources/index.js';
import type { ServiceNowClient } from '../../src/servicenow/client.js';
import { probeAll, toLastProbe } from '../../src/servicenow/probes.js';
import { readRelease, RELEASE_PROPERTIES, releaseFrom, releaseWords } from '../../src/servicenow/release.js';
import { instanceSchema } from '../../src/store/schema.js';
import { fakeRest } from '../helpers/fake-rest.js';

/**
 * ARC-09-C297, first step: the release of the instance is read once by the probe, printed, and kept with the probe's result.
 *
 * The documentation prints a build as `glide-australia-02-11-2026`. Which property holds it on an instance is not documented in the
 * areas searched, so one list of names decides, and a value that is no build is "not read", never a guess and never a failure.
 */
const BUILD = 'glide-australia-02-11-2026';
const [FIRST, SECOND] = RELEASE_PROPERTIES;

/** A client that keeps what it was asked and answers with these rows, or fails. */
const client = (rows: unknown[] | Error) => {
  const asked: Array<Record<string, unknown>> = [];
  return { asked, queryRecords: async (params: Record<string, unknown>) => {
    asked.push(params);
    if (rows instanceof Error) throw rows;
    return { count: rows.length, records: rows };
  } };
};

describe('ARC-09-C297 — a build name is found in a value, and nothing else is taken for one', () => {
  it.each([
    [BUILD, BUILD],
    [`${BUILD}__patch4-hotfix1_05-20-2026_1530.zip`, `${BUILD}__patch4-hotfix1_05-20-2026_1530`],
    ['Glide-WashingtonDC-12-20-2023', 'glide-washingtondc-12-20-2023'],
    ['', null], ['Australia', null], ['1.2.3', null], ['glide-', null], ['https://example.invalid/glide', null], [undefined, null], [42, null],
  ])('%s', (value, build) => {
    expect(releaseFrom([{ name: FIRST, value }])).toBe(build);
  });

  it('the first name of the list decides, whatever order the rows come in, and a name outside the list never does', () => {
    const other = 'glide-zurich-07-01-2025';
    expect(releaseFrom([{ name: SECOND, value: other }, { name: FIRST, value: BUILD }])).toBe(BUILD);
    expect(releaseFrom([{ name: FIRST, value: 'no build' }, { name: SECOND, value: other }])).toBe(other);
    expect(releaseFrom([{ name: 'x.of.a.customer', value: BUILD }])).toBeNull();
  });

  it('a long line costs no time', () => {
    const started = Date.now();
    expect(releaseFrom([{ name: FIRST, value: 'glide-'.repeat(20_000) }])).toBeNull();
    expect(releaseFrom([{ name: FIRST, value: `${BUILD}${'_x'.repeat(40_000)}` }])!.length).toBeLessThanOrEqual(120);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('ARC-09-C297 — the reading', () => {
  it('is one request for the names of the list, two fields', async () => {
    const c = client([{ name: FIRST, value: BUILD }]);
    expect(await readRelease(c)).toBe(BUILD);
    expect(c.asked).toEqual([{ table: 'sys_properties', query: `nameIN${RELEASE_PROPERTIES.join(',')}`, fields: 'name,value', limit: RELEASE_PROPERTIES.length }]);
  });

  it('a refusal and an empty answer are "not read", and no error', async () => {
    expect(await readRelease(client(new Error('403')))).toBeNull();
    expect(await readRelease(client([]))).toBeNull();
  });

  it('is said with the family first and the whole build behind it', () => {
    expect(releaseWords(BUILD)).toBe(`Australia (${BUILD})`);
    expect(releaseWords('glide-washingtondc-12-20-2023')).toBe('Washington DC (glide-washingtondc-12-20-2023)');
    expect(releaseWords(null)).toBe('not read');
  });
});

describe('ARC-09-C297 — the probe reads it after the sign-in, and the store keeps it', () => {
  const USER = 'svc.snowarch';
  const rest = (props: object) => fakeRest({ sys_user: { status: 200 }, sys_user_has_role: { status: 200, records: [] }, sys_update_set: { status: 200 },
    sys_script_include: { status: 200 }, cmdb_ci: { status: 200 }, sys_atf_test: { status: 200 }, sys_properties: props as never });
  const fluent = () => ({ installed: false });

  it('a build that was read is in the record, and the store takes the record', async () => {
    const last = toLastProbe(await probeAll(rest({ status: 200, records: [{ name: FIRST, value: BUILD }] }), { username: USER, fluent }));
    expect(last.release).toBe(BUILD);
    const auth = { method: 'basic', username: USER, password: ['pw', '-', '42'].join('') };
    const stored = instanceSchema.parse({ url: 'https://dev12345.service-now.com', environment: 'pdi', preset: 'pdi-developer', auth, lastProbe: last });
    expect((stored.lastProbe as Record<string, unknown>).release).toBe(BUILD);
  });

  it('one that could not be read changes nothing else of the result, and is told', async () => {
    const all = await probeAll(rest({ status: 403 }), { username: USER, fluent });
    expect(all.auth.status).toBe('ok');
    expect(all.release).toBeNull();
    expect(describeProbes(all)).toMatch(/ · release not read$/);
    expect(describeProbes({ ...all, release: BUILD })).toMatch(/ · release Australia \(glide-australia-02-11-2026\)$/);
  });

  it('after a refused sign-in nothing is asked, kept or said', async () => {
    const refused = fakeRest({ sys_user: { status: 401 } });
    const all = await probeAll(refused, { username: USER });
    expect(refused.calls).toEqual(['sys_user']);
    expect(toLastProbe(all)).not.toHaveProperty('release');
    expect(describeProbes(all)).not.toContain('release');
  });
});

describe('ARC-09-C297 — the mention instance:info says the release by the same reading', () => {
  it('names it beside the properties, or says that it was not read', async () => {
    const rows = [{ name: 'instance.name', value: 'x' }, { name: FIRST, value: BUILD }];
    const c = client(rows);
    expect(await readResource(c as unknown as ServiceNowClient, 'servicenow://instance:info'))
      .toEqual({ release: `Australia (${BUILD})`, instance_properties: { count: 2, records: rows } });
    expect(c.asked[0]).toMatchObject({ table: 'sys_properties', query: `nameIN${[...RELEASE_PROPERTIES, 'instance.name'].join(',')}` });
    expect(await readResource(client([]) as unknown as ServiceNowClient, 'servicenow://instance:info')).toMatchObject({ release: 'not read' });
  });
});
