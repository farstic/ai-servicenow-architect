// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Fluent / GlideQuery-style tools — modern query interface for ServiceNow.
 *
 * Provides:
 *   - fluent_query: GlideQuery-style chained query builder (select, where, aggregate)
 *   - batch_request: Execute multiple API operations in a single HTTP call
 *   - execute_script: Run server-side GlideQuery/GlideRecord scripts via Background Script
 *
 * These tools give AI agents a modern, expressive way to interact with ServiceNow
 * that mirrors the GlideQuery API developers use in the platform.
 */
import { execFile as execFileCb } from 'child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'util';
import { npmSpelling } from '../cli/tty.js';
import { aggregateAsked, codeOfStatus, type ServiceNowClient } from '../servicenow/client.js';
import { checkFluent, npmRoot, type FluentCheck } from '../servicenow/probes.js';
import { maskPathForShell } from '../store/paths.js';
import { requireForBatch, TABLE_SWITCHES } from '../utils/table-family.js';
import { ServiceNowError, markMayBeDone } from '../utils/errors.js';
import { requireFluent, requireScripting, requireWrite } from '../utils/permissions.js';
import { auditItems } from '../audit/line.js';
import { listAnswer } from '../utils/list-page.js';
import { Writes, listed } from './item-by-item.js';
import { inQuery } from '../utils/query-value.js';
import type { ToolDefinition } from './types.js';

const execFileAsync = promisify(execFileCb);

/** What starting the ServiceNow SDK takes from this machine. A test gives its own. */
export interface SdkMachine {
  /** The SDK of a project, from its folder upwards (`own`); without a project, or when it has none, the one that the doctor finds. */
  find: (project?: string) => FluentCheck & { own?: boolean };
  start: (file: string, args: string[], timeoutMs: number) => Promise<{ stdout: string; stderr: string }>;
  /** npm as a reader of the error can type it. */
  npm: string;
}

/** Exported for the test of the start itself, which no stand-in can hold. */
export const thisMachine = (): SdkMachine => ({
  find: (project) => {
    const own = project ? checkFluent({ from: join(project, 'package.json'), runNpm: () => null }) : { installed: false };
    return own.installed ? { ...own, own: true } : checkFluent({ runNpm: () => npmRoot(20_000) });
  },
  // Node itself, and no shell: `npx` is a `.cmd` on Windows, which a direct start does not find, and what the model gives as an
  // argument must not be read by a command interpreter.
  start: (file, args, timeoutMs) => execFileAsync(process.execPath, [file, ...args],
    { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true }),
  npm: npmSpelling(),
});

/** What a package.json says; nothing, when it is not there or is damaged. */
function saidIn(packageJson: string): Record<string, unknown> {
  try { return Object(JSON.parse(readFileSync(packageJson, 'utf8'))); } catch { return {}; }
}

/** The file that the command `now-sdk` starts, from the package's own `bin`: one file, or a list of commands. */
function commandFile(packageJson: string): string | null {
  const { bin } = saidIn(packageJson);
  const file = bin !== null && typeof bin === 'object' ? (bin as Record<string, unknown>)['now-sdk'] : bin;
  return typeof file === 'string' && file !== '' ? join(dirname(packageJson), file) : null;
}

/** Does this project name the SDK among its packages? Then it is built with the version that it names, and with no other. */
function namesSdk(project: string): boolean {
  const { devDependencies, dependencies } = saidIn(join(project, 'package.json'));
  return [devDependencies, dependencies].some((list) => '@servicenow/sdk' in Object(list));
}

/** Why a run ended that the SDK did not end itself. Its lines may stop anywhere then, so this stands before them. */
function cutOff({ killed, signal, code }: { killed?: boolean; signal?: string | null; code?: unknown }, timeoutMs: number): string {
  if (killed) return `it did not finish within ${timeoutMs / 1000} seconds`;
  if (signal) return `it was ended by the signal ${signal}`;
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'it wrote more than 10 MB and was stopped';
  return typeof code === 'string' ? `it could not be started (${code})` : '';
}

async function runNowSdk(args: string[], timeoutMs: number, { find, start, npm }: SdkMachine, project?: string): Promise<{ stdout: string; stderr: string }> {
  const { where, own } = find(project);
  if (project && !own && namesSdk(project)) {
    throw new ServiceNowError(`This project names the ServiceNow SDK in its package.json and does not have it yet: run ${npm} install in ${maskPathForShell(project)}`,
      'FLUENT_ERROR');
  }
  if (!where) {
    throw new ServiceNowError(`The ServiceNow SDK was not found. Install it for your user: ${npm} i -g @servicenow/sdk`, 'FLUENT_NOT_INSTALLED');
  }
  const file = commandFile(where);
  if (!file) {
    // One that is installed for the user would not be looked at while the project has its own.
    throw new ServiceNowError(own
      ? `The ServiceNow SDK of this project is damaged: run ${npm} install in the project's folder`
      : `The installed ServiceNow SDK does not name its command. Install it again with: ${npm} i -g @servicenow/sdk`, 'FLUENT_ERROR');
  }
  try {
    return await start(file, args, timeoutMs);
  } catch (error: any) {
    // Not `error.message`: it is the command line, with the folder of the user's account in it. Both streams: the SDK writes its
    // errors to stdout, and a warning of Node on stderr must not take their place.
    const said = [cutOff(error, timeoutMs), error.stdout, error.stderr].map((text) => String(text ?? '').trim()).filter(Boolean).join('\n');
    throw new ServiceNowError(`now-sdk error: ${said || `it ended with exit code ${error.code}`}`, 'FLUENT_ERROR');
  }
}

/** The methods of an operation in a batch. */
const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'];

export function fluentToolManifest(): ToolDefinition[] {
  return [
    {
      name: 'snow_fluent_query',
      description:
        'GlideQuery-style fluent query builder. Supports select, where, aggregate (COUNT/AVG/SUM/MIN/MAX), ' +
        'orderBy, limit, and groupBy. Returns records or aggregate results. ' +
        'Example: { table: "incident", where: [["active","=",true],["priority","<",3]], select: ["number","short_description"], limit: 10 }',
      inputSchema: {
        type: 'object',
        properties: {
          table: { type: 'string', description: 'Table name (e.g., "incident")' },
          where: {
            type: 'array',
            description: 'Array of conditions: [field, operator, value]. Operators: =, !=, >, >=, <, <=, LIKE, CONTAINS, NOT LIKE, STARTSWITH, ENDSWITH, IN, NOT IN, BETWEEN (value: [from, to]), ISEMPTY and ISNOTEMPTY (no value). Two entries mean equality: [field, value]',
            items: {
              type: 'array',
              items: {},
              minItems: 2,
              maxItems: 3,
            },
          },
          orWhere: {
            type: 'array',
            description: 'Alternatives to the LAST condition of where (same format): where [a, b] with orWhere [c] means a and (b or c). Without where it is refused',
            items: {
              type: 'array',
              items: {},
              minItems: 2,
              maxItems: 3,
            },
          },
          select: {
            type: 'array',
            description: 'Fields to return. Supports dot-walking (e.g., "caller_id.email"). If omitted, returns all fields.',
            items: { type: 'string' },
          },
          aggregate: {
            type: 'string',
            description: 'Aggregate operation: COUNT, AVG, SUM, MIN, MAX',
            enum: ['COUNT', 'AVG', 'SUM', 'MIN', 'MAX'],
          },
          aggregateField: {
            type: 'string',
            description: 'Field to aggregate on (required for AVG, SUM, MIN, MAX)',
          },
          groupBy: {
            type: 'string',
            description: 'Field to group results by (for aggregate queries)',
          },
          orderBy: {
            type: 'string',
            description: 'Field to sort by. Prefix with "-" for descending.',
          },
          limit: {
            type: 'number',
            description: 'Max records to return (default: 20, max: 200)',
          },
          displayValue: {
            type: 'boolean',
            description: 'Give each field as { value, display_value }: what is stored and what a person reads (default false)',
          },
        },
        required: ['table'],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_fluent_request_batch',
      description:
        'Execute multiple ServiceNow REST API operations in a single HTTP call (the Batch API). ' +
        'Each operation specifies id, method, URL path (relative, with its query) and an optional body; the body is ' +
        'sent Base64 encoded, as the Batch API requires, and each result body comes back decoded (parsed when it is JSON). ' +
        'This tool accepts at most 50 operations. The answer begins with how many succeeded and which did not: `failed`, and `unserviced` ' +
        'with a `note` for those that the platform did not process because of a size or processing limit: they have NOT been run. ' +
        `${TABLE_SWITCHES} One such operation refuses the whole batch before anything is sent.`,
      inputSchema: {
        type: 'object',
        properties: {
          operations: {
            type: 'array',
            description: 'Array of REST operations to execute',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Unique operation ID for correlating responses' },
                method: { type: 'string', description: 'HTTP method: GET, POST, PATCH, DELETE', enum: METHODS },
                url: { type: 'string', description: 'API URL path (e.g., "/api/now/table/incident?sysparm_limit=5")' },
                body: { type: 'object', description: 'Request body for POST/PATCH operations' },
              },
              required: ['id', 'method', 'url'],
            },
            minItems: 1,
            maxItems: 50,
          },
        },
        required: ['operations'],
      },
      gate: 'write',
      mutates: true,
    },
    {
      name: 'snow_fluent_script_exec',
      description: '[Unsupported] Execute a server-side script: no working endpoint exists on this instance. Run the script in System Definition > Scripts - Background, or author it as a Fix Script (sys_script_fix) and run it from the UI.',
      inputSchema: {
        type: 'object',
        properties: {
          script: {
            type: 'string',
            description: 'Server-side JavaScript to execute. Use gs.print() or gs.info() for output.',
          },
          scope: {
            type: 'string',
            description: 'Application scope to run in (default: global)',
          },
        },
        required: ['script'],
      },
      // `scripting`, matching the requireScripting() the case actually calls. It was declared
      // `write`, so the generated ask-list under-reported it: a caller reading the contract
      // would have believed WRITE alone was enough to run it.
      gate: 'scripting',
      mutates: true,
      // Registered, and always refuses: no REST endpoint backs it. It stays registered so a
      // caller reaching for a server-side script finds it and is told the route that works.
      unsupported: true,
      runsServerScript: true,
    },
    {
      name: 'snow_fluent_explain',
      description:
        'Run `now-sdk explain <topic>` of the installed ServiceNow SDK to get its documentation on a topic. ' +
        'Returns explanations of fluent APIs, types, patterns, and best practices.',
      inputSchema: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description: 'Topic to explain (e.g., "GlideQuery", "table API", "scoped app")',
          },
        },
        required: ['topic'],
      },
      gate: 'none',
      mutates: false,
    },
    {
      name: 'snow_fluent_init',
      description:
        'Initialize a new ServiceNow fluent/now-sdk project. Runs `now-sdk init` of the installed ServiceNow SDK. ' +
        'REQUIRES FLUENT_ENABLED=true and WRITE_ENABLED=true.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Project name' },
          template: { type: 'string', description: 'Project template (optional)' },
          directory: { type: 'string', description: 'Target directory (optional, defaults to cwd)' },
        },
        required: ['name'],
      },
      gate: 'fluent',
      mutates: true,
      alsoRequires: 'write',
    },
    {
      name: 'snow_fluent_build',
      description:
        'Build a ServiceNow fluent/now-sdk project. Runs `now-sdk build` of the ServiceNow SDK that the project has, or of the one installed for the user. ' +
        'Writes into the project: it empties and fills the output folder, and can change src/fluent/generated/keys.ts. ' +
        'REQUIRES FLUENT_ENABLED=true and WRITE_ENABLED=true.',
      inputSchema: {
        type: 'object',
        properties: {
          directory: { type: 'string', description: 'Project directory (optional, defaults to cwd)' },
        },
        required: [],
      },
      gate: 'fluent',
      mutates: true,
      alsoRequires: 'write',
    },
    {
      name: 'snow_fluent_validate',
      description:
        'Validate a ServiceNow fluent/now-sdk project. Runs `now-sdk validate` of the installed ServiceNow SDK. ' +
        'REQUIRES FLUENT_ENABLED=true.',
      inputSchema: {
        type: 'object',
        properties: {
          directory: { type: 'string', description: 'Project directory (optional, defaults to cwd)' },
        },
        required: [],
      },
      gate: 'fluent',
      mutates: false,
    },
  ];
}

// ─── Fluent Query Builder ────────────────────────────────────────────────────

/** What a condition is written with here, and the operator of an encoded query (`markdown/platform-user-interface/r_OpAvailableFiltersQueries.md`). */
const OPERATORS: Record<string, string> = {
  '=': '=', '!=': '!=', '>': '>', '>=': '>=', '<': '<', '<=': '<=', LIKE: 'LIKE', CONTAINS: 'LIKE', 'NOT LIKE': 'NOT LIKE', STARTSWITH: 'STARTSWITH', ENDSWITH: 'ENDSWITH',
  IN: 'IN', 'NOT IN': 'NOT IN', BETWEEN: 'BETWEEN', ISEMPTY: 'ISEMPTY', ISNOTEMPTY: 'ISNOTEMPTY',
};
const WITHOUT_VALUE = ['ISEMPTY', 'ISNOTEMPTY'];

/** One condition. An operator that is not known was sent as `=` until ARC-09-C350, so NOT LIKE gave the opposite of what was asked. */
function conditionOf(given: unknown, at: string): string {
  const refused = (why: string): ServiceNowError => new ServiceNowError(`${at} ${why}. Nothing was read.`, 'INVALID_REQUEST');
  const [field, second, third] = given as [unknown, unknown, unknown];
  const size = (given as unknown[]).length;
  if (typeof field !== 'string' || !/^[a-z][\w.]*$/i.test(field)) throw refused(`begins with ${JSON.stringify(field)}, which is no name of a field`);
  const word = String(second).toUpperCase().trim();
  const several = (v: unknown, op: string): void => { if (Array.isArray(v)) throw refused(`has several values for ${op}, which takes one: for several use IN or NOT IN`); };
  if (size === 2 && !WITHOUT_VALUE.includes(word)) {
    several(second, '=');
    if (second === null) throw refused('has null as its value: for an empty field use ISEMPTY');
  }
  if (size === 2) return WITHOUT_VALUE.includes(word) ? `${field}${word}` : `${field}=${inQuery(second)}`;
  const operator = OPERATORS[word];
  if (!operator) throw refused(`has the operator ${JSON.stringify(second)}, and there are ${Object.keys(OPERATORS).join(', ')}`);
  if (WITHOUT_VALUE.includes(operator)) return `${field}${operator}`;
  if (operator === 'BETWEEN') {
    if (!Array.isArray(third) || third.length !== 2) throw refused('needs two values for BETWEEN, as [from, to]');
    return `${field}BETWEEN${third.map(inQuery).join('@')}`;
  }
  if (third === undefined || third === null) throw refused(`has no value for ${operator}`);
  if (!['IN', 'NOT IN'].includes(operator)) several(third, operator);
  return `${field}${operator}${inQuery(Array.isArray(third) ? third.join(',') : third)}`;
}

/** `^OR` belongs to the condition before it: a^b^ORc is a and (b or c). So `orWhere` widens the last of `where`, and without one there is nothing to widen. */
function buildEncodedQuery(where: unknown[] = [], orWhere: unknown[] = []): string {
  if (orWhere.length > 0 && where.length === 0) {
    throw new ServiceNowError('orWhere gives alternatives to the last condition of where, and there is none. Nothing was read.', 'INVALID_REQUEST');
  }
  return where.map((c, i) => conditionOf(c, `where[${i}]`)).join('^') + orWhere.map((c, i) => `^OR${conditionOf(c, `orWhere[${i}]`)}`).join('');
}

/** What an item of a batch says when it is no success: the message of the instance, or the beginning of its text. */
function saidBy(body: unknown): string {
  const { message, detail } = ((body as { error?: { message?: unknown; detail?: unknown } } | null)?.error ?? {}) as { message?: unknown; detail?: unknown };
  const text = [message, detail].filter(Boolean).map(String).join(': ') || (typeof body === 'string' ? body : JSON.stringify(body ?? ''));
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * ARC-09-C340 - what became of the operations, in front of their answers. The batch is answered with 200 whatever its items say
 * (`markdown/api-reference/rest-apis/batch-api.md`), and a long answer is cut at its end, where the refused ones can stand. An operation that changes
 * something and was not done is a warning: a playbook went on after it as if it were.
 */
function countsFirst(operations: Array<{ id?: unknown; method?: unknown }>, answer: Record<string, any>): Record<string, unknown> {
  const results: Array<{ id?: unknown; status_code?: unknown; body?: unknown }> = Array.isArray(answer.results) ? answer.results : [];
  const unserviced: string[] = (Array.isArray(answer.unserviced) ? answer.unserviced : []).map(String);
  const changes = new Set(operations.filter(({ method }) => String(method).toUpperCase() !== 'GET').map(({ id }) => String(id)));
  const writes = new Writes();
  const notDone = (id: string, error: ServiceNowError): void => { if (changes.has(id)) writes.fail(`operation ${id}`, error); };

  const failed = results.filter(({ status_code: status }) => !(Number(status) >= 200 && Number(status) < 300)).map(({ id, status_code: status, body }) => {
    const message = saidBy(body);
    const error = new ServiceNowError(`HTTP ${status}${message ? `: ${message}` : ''}`, codeOfStatus(Number(status), message));
    // The same line as for a single request (ARC-09-C332): a 5xx other than 503 does not say how far it came.
    notDone(String(id), Number(status) >= 500 && Number(status) !== 503 ? markMayBeDone(error) : error);
    return { id, status, message };
  });
  for (const id of unserviced) notDone(id, new ServiceNowError('It was not processed, so it has not been run.', 'BATCH_FAILED'));
  const heardOf = new Set([...results.map(({ id }) => String(id)), ...unserviced]);
  const silent = operations.map(({ id }) => String(id)).filter((id) => !heardOf.has(id));
  for (const id of silent) notDone(id, markMayBeDone(new ServiceNowError('The answer does not speak of it: read the record before you send it again.', 'REQUEST_FAILED')));

  const succeeded = results.length - failed.length;
  const some = (what: string, ids: string[]): string => (ids.length > 0 ? ` ${what} (${ids.length}): ${listed(ids)}.` : '');
  return {
    summary: `${succeeded} of ${operations.length} operation(s) succeeded.${some('Failed', failed.map(({ id }) => String(id)))}${some('NOT RUN', unserviced)}${some('Without an answer', silent)}`,
    batch_id: answer.batch_id, total: operations.length, succeeded, failed, unserviced, ...(silent.length > 0 ? { without_answer: silent } : {}),
    ...(answer.note ? { note: answer.note } : {}), ...(writes.warnings.length > 0 ? { warnings: writes.warnings } : {}), results,
  };
}

export async function dispatchFluentAction(
  client: ServiceNowClient,
  name: string,
  args: Record<string, any>,
  machine: SdkMachine = thisMachine()
): Promise<any> {
  switch (name) {
    case 'snow_fluent_query': {
      const table = args.table;
      if (!table) throw new ServiceNowError('table is required', 'INVALID_REQUEST');

      const query = buildEncodedQuery(args.where, args.orWhere);
      const limit = Math.min(args.limit || 20, 200);

      // Aggregate query path
      if (args.aggregate) {
        const aggregate = aggregateAsked(args.aggregate, args.aggregateField, 'aggregateField');
        const result = await client.runAggregateQuery(table, { groupBy: args.groupBy, aggregate, field: args.aggregateField, query });
        const checked = await client.checkFigure(table, query, result, [args.groupBy, args.aggregateField]);
        return {
          type: 'aggregate',
          operation: aggregate,
          field: args.aggregateField || null,
          groupBy: args.groupBy || null,
          ...checked,
          result,
        };
      }

      // Select query path
      const fields = args.select ? args.select.join(',') : undefined;
      const orderBy = args.orderBy || undefined;

      const result = await client.queryRecords({
        table,
        query: query || undefined,
        fields,
        limit,
        orderBy,
        asked: true,
        ...(args.displayValue ? { displayValue: 'all' as const } : {}),
      });

      return listAnswer(result, 'records', { type: 'select', table, query: query || null, fields: args.select || 'all' });
    }

    case 'snow_fluent_request_batch': {
      requireWrite();
      const operations = args.operations;
      if (!operations || !Array.isArray(operations) || operations.length === 0) {
        throw new ServiceNowError('operations array is required', 'INVALID_REQUEST');
      }
      requireForBatch(operations);
      if (operations.length > 50) {
        throw new ServiceNowError('Maximum 50 operations per batch', 'INVALID_REQUEST');
      }
      const other = operations.findIndex(({ method }) => !METHODS.includes(String(method).toUpperCase()));
      if (other >= 0) {
        throw new ServiceNowError(`operations[${other}].method is one of ${METHODS.join(', ')}, and not ${JSON.stringify(operations[other].method)}. Nothing was sent.`, 'INVALID_REQUEST');
      }

      const started = performance.now();
      let ended: { results?: unknown; error?: unknown } = {};
      try {
        const answer = await client.batchRequest(operations);
        ended = { results: answer.results };
        return countsFirst(operations, answer);
      } catch (error) {
        ended = { error };
        throw error;
      } finally {
        auditItems(name, operations, Math.round(performance.now() - started), ended);
      }
    }

    case 'snow_fluent_script_exec': {
      requireScripting();
      // Retired by ARC-04-S08, same reason as snow_deploy_background_script_exec: it called
      // client.executeScript, which posted to sys_script_execution — an endpoint that does
      // not exist. Registered, gated, and failing before any HTTP.
      throw new ServiceNowError(
        'Server-side script execution has no supported REST endpoint on this instance. Run the '
        + 'script in System Definition > Scripts - Background, or author it as a Fix Script '
        + '(sys_script_fix) and run it from the UI.',
        'UNSUPPORTED_ON_THIS_INSTANCE');
    }

    case 'snow_fluent_explain': {
      const topic = args.topic;
      if (!topic) throw new ServiceNowError('topic is required', 'INVALID_REQUEST');
      const result = await runNowSdk(['explain', topic], 30000, machine);
      return { topic, output: result.stdout, stderr: result.stderr || undefined };
    }

    case 'snow_fluent_init': {
      requireFluent();
      requireWrite();
      const name = args.name;
      if (!name) throw new ServiceNowError('name is required', 'INVALID_REQUEST');
      const initArgs = ['init', '--name', name];
      if (args.template) initArgs.push('--template', args.template);
      if (args.directory) initArgs.push('--directory', args.directory);
      const result = await runNowSdk(initArgs, 60000, machine);
      return { action: 'project_initialized', name, output: result.stdout, stderr: result.stderr || undefined };
    }

    case 'snow_fluent_build': {
      requireFluent();
      requireWrite();
      // `now-sdk build <source>` (application-development/servicenow-sdk/servicenow-sdk-cli-commands.md): the folder is the argument.
      // `--directory` is an option the command does not know and ignores, so the server's own folder was built. From the root,
      // so that no name of a folder is read as an option.
      const folder = resolve(args.directory ?? '');
      const result = await runNowSdk(['build', ...(args.directory ? [folder] : [])], 120000, machine, folder);
      return { action: 'build_completed', output: result.stdout, stderr: result.stderr || undefined };
    }

    case 'snow_fluent_validate': {
      requireFluent();
      const validateArgs = ['validate'];
      if (args.directory) validateArgs.push('--directory', args.directory);
      const result = await runNowSdk(validateArgs, 60000, machine);
      return { action: 'validation_completed', output: result.stdout, stderr: result.stderr || undefined };
    }

    default:
      return null;
  }
}
