// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  dispatchCmdbReconciliationAction,
  cmdbReconciliationToolManifest,
} from '../../src/tools/cmdb-reconciliation.js';
import type { ServiceNowClient } from '../../src/servicenow/client.js';
import { withPreset } from '../helpers/preset.js';

withPreset('pdi-developer');

const mockClient = {
  queryRecords: vi.fn(),
  getRecord: vi.fn(),
  createRecord: vi.fn(),
  updateRecord: vi.fn(),
  deleteRecord: vi.fn(),
  callNowAssist: vi.fn(),
  batchRequest: vi.fn(),
  executeScript: vi.fn(),
  // The class has a column `active` (ARC-09-C349: a class without one is not filtered by it).
  checkField: vi.fn(),
  confirmNothing: vi.fn(),
  runAggregateQuery: vi.fn(),
} as unknown as ServiceNowClient;

describe('cmdbReconciliationToolManifest', () => {
  it('returns 4 CMDB reconciliation tools', () => {
    const tools = cmdbReconciliationToolManifest();
    expect(tools).toHaveLength(4);
    const names = tools.map(t => t.name);
    expect(names).toContain('snow_cmdb_duplicates_query');
    expect(names).toContain('snow_cmdb_orphans_query');
    expect(names).toContain('snow_cmdb_stale_query');
    expect(names).toContain('snow_cmdb_reconcile');
  });
});

describe('dispatchCmdbReconciliationAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null for unmatched tool names', async () => {
    const result = await dispatchCmdbReconciliationAction(mockClient, 'unknown_tool', {});
    expect(result).toBeNull();
  });

  describe('snow_cmdb_duplicates_query', () => {
    it('finds CIs with matching fields', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValue({
        count: 4,
        records: [
          { sys_id: 'a1', name: 'Web Server', sys_class_name: 'cmdb_ci_server', serial_number: 'SN001', ip_address: '10.0.0.1' },
          { sys_id: 'a2', name: 'Web Server', sys_class_name: 'cmdb_ci_server', serial_number: 'SN001', ip_address: '10.0.0.1' },
          { sys_id: 'b1', name: 'DB Server', sys_class_name: 'cmdb_ci_server', serial_number: 'SN002', ip_address: '10.0.0.2' },
          { sys_id: 'b2', name: 'DB Server', sys_class_name: 'cmdb_ci_server', serial_number: 'SN002', ip_address: '10.0.0.2' },
        ],
      });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_duplicates_query', {});

      expect(result.scanned).toBe(4);
      expect(result.duplicate_groups).toBe(2);
      expect(result.duplicates[0].count).toBe(2);
      expect(result.ci_class).toBe('cmdb_ci');
    });

    it('uses custom match fields and CI class', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValue({
        count: 2,
        records: [
          { sys_id: 'x1', name: 'App1', sys_class_name: 'cmdb_ci_appl', host_name: 'host1' },
          { sys_id: 'x2', name: 'App1', sys_class_name: 'cmdb_ci_appl', host_name: 'host1' },
        ],
      });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_duplicates_query', {
        ci_class: 'cmdb_ci_appl',
        match_fields: ['name', 'host_name'],
      });

      expect(result.ci_class).toBe('cmdb_ci_appl');
      expect(result.match_fields).toEqual(['name', 'host_name']);
      expect(result.duplicate_groups).toBe(1);
      expect(mockClient.queryRecords).toHaveBeenCalledWith(
        expect.objectContaining({ table: 'cmdb_ci_appl' })
      );
    });

    it('skips records where all match fields are empty', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValue({
        count: 3,
        records: [
          { sys_id: 'a1', name: '', sys_class_name: 'cmdb_ci', serial_number: '', ip_address: '' },
          { sys_id: 'a2', name: '', sys_class_name: 'cmdb_ci', serial_number: '', ip_address: '' },
          { sys_id: 'b1', name: 'Server', sys_class_name: 'cmdb_ci', serial_number: 'SN1', ip_address: '10.0.0.1' },
        ],
      });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_duplicates_query', {});

      // Empty-field records should be skipped, leaving only 1 unique non-empty record — no duplicates
      expect(result.duplicate_groups).toBe(0);
    });
  });

  describe('snow_cmdb_orphans_query', () => {
    it('finds CIs with no relationships', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        count: 2, total: 2, truncated: false,
        records: [
          { sys_id: 'ci1', name: 'Orphan Server', sys_class_name: 'cmdb_ci_server', operational_status: '1' },
          { sys_id: 'ci2', name: 'Connected Server', sys_class_name: 'cmdb_ci_server', operational_status: '1' },
        ],
      });
      // The relationships of both, in groups: ci2 is a child in one, and nobody is a parent.
      (mockClient.runAggregateQuery as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ stats: { count: '1' }, groupby_fields: [{ field: 'child', value: 'ci2' }] }]);

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_orphans_query', {});

      expect(result.orphan_count).toBe(1);
      expect(result.orphans[0].sys_id).toBe('ci1');
      expect(result.orphans[0].name).toBe('Orphan Server');
      expect(result.scanned).toBe(2);
    });

    it('uses custom CI class', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ count: 0, total: 0, truncated: false, records: [] });

      await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_orphans_query', {
        ci_class: 'cmdb_ci_linux_server',
        limit: 10,
      });

      expect(mockClient.queryRecords).toHaveBeenCalledWith(
        expect.objectContaining({ table: 'cmdb_ci_linux_server' })
      );
    });
  });

  describe('snow_cmdb_stale_query', () => {
    it('finds CIs not updated in N days', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValue({
        count: 3, total: 3,
        records: [
          { sys_id: 's1', name: 'Old Server', sys_updated_on: '2024-01-01', operational_status: '1' },
          { sys_id: 's2', name: 'Ancient DB', sys_updated_on: '2023-06-15', operational_status: '1' },
          { sys_id: 's3', name: 'Forgotten App', sys_updated_on: '2023-03-01', operational_status: '1' },
        ],
      });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_stale_query', {
        days_threshold: 60,
      });

      expect(result.days_threshold).toBe(60);
      expect(result.stale_count).toBe(3);
      expect(result.stale_cis).toHaveLength(3);
      expect(mockClient.queryRecords).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.stringContaining('gs.daysAgo(60)'),
        })
      );
    });

    it('uses default 90-day threshold', async () => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockResolvedValue({ count: 0, records: [] });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_stale_query', {});

      expect(result.days_threshold).toBe(90);
      expect(mockClient.queryRecords).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.stringContaining('gs.daysAgo(90)'),
        })
      );
    });
  });

  describe('snow_cmdb_reconcile', () => {
    // ARC-09-C340: the CIs are read before the first write. What it does with their relationships is in item-by-item.test.ts.
    const [ONE, TWO, THREE] = ['1', '2', '3'].map((n) => n.repeat(32)) as [string, string, string];
    beforeEach(() => {
      (mockClient.queryRecords as ReturnType<typeof vi.fn>).mockImplementation(async ({ table, query }: { table: string; query: string }) => {
        const records = table === 'cmdb_ci' ? query.replace('sys_idIN', '').split(',').map((sys_id) => ({ sys_id, name: 'x' })) : [];
        return { records, count: records.length, total: records.length };
      });
      // No CI has a relationship, and each of them is stale.
      (mockClient as unknown as { countRecords: unknown }).countRecords = vi.fn(async (table: string) => (table === 'cmdb_ci' ? 1 : 0));
    });

    it('returns planned actions in dry_run mode', async () => {
      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
        action: 'retire_stale',
        targets: [ONE, TWO],
        dry_run: true,
      });

      expect(result.dry_run).toBe(true);
      expect(result.results).toHaveLength(2);
      expect(result.results[0].status).toBe('dry_run');
      expect(result.results[0].action).toBe('retire');
      expect(mockClient.updateRecord).not.toHaveBeenCalled();
    });

    it('defaults to dry_run when not explicitly set to false', async () => {
      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
        action: 'remove_orphans',
        targets: [ONE],
      });

      expect(result.dry_run).toBe(true);
      expect(result.results[0].status).toBe('dry_run');
    });

    it('executes retire_stale when dry_run=false', async () => {
      (mockClient.updateRecord as ReturnType<typeof vi.fn>).mockResolvedValue({ sys_id: ONE });

      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
        action: 'retire_stale',
        targets: [ONE],
        dry_run: false,
      });

      expect(result.dry_run).toBe(false);
      expect(result.results[0].status).toBe('completed');
      expect(mockClient.updateRecord).toHaveBeenCalledWith('cmdb_ci', ONE, {
        operational_status: 6,
        install_status: 7,
      });
    });

    it('merge_duplicates keeps the first target as survivor', async () => {
      const result = await dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
        action: 'merge_duplicates',
        targets: [ONE, TWO, THREE],
        dry_run: true,
      });

      expect(result.results).toHaveLength(3);
      expect(result.results[0].sys_id).toBe(ONE);
      expect(result.results[0].action).toBe('keep');
      expect(result.results[1].action).toBe('retire');
      expect(result.results[2].action).toBe('retire');
    });

    it('merge_duplicates throws when only one target provided', async () => {
      await expect(
        dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
          action: 'merge_duplicates',
          targets: [ONE],
          dry_run: false,
        })
      ).rejects.toThrow('at least 2 targets');
    });

    it('throws for invalid action', async () => {
      await expect(
        dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
          action: 'invalid_action',
          targets: [ONE],
        })
      ).rejects.toThrow('Invalid action');
    });

    it('throws when targets is empty', async () => {
      await expect(
        dispatchCmdbReconciliationAction(mockClient, 'snow_cmdb_reconcile', {
          action: 'retire_stale',
          targets: [],
        })
      ).rejects.toThrow('targets must be a non-empty array');
    });
  });
});
