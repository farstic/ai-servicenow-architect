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
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'util';
import { npmSpelling } from '../cli/tty.js';
import { maskProxiesIn } from '../servicenow/net-errors.js';
import { checkFluent, npmRoot } from '../servicenow/probes.js';
import { maskHome, maskPathForShell } from '../store/paths.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireFluent, requireScripting, requireWrite } from '../utils/permissions.js';
const execFileAsync = promisify(execFileCb);
/** Exported for the tests of what no stand-in can hold: the start itself, and an npm that does not answer within the limit. */
export const thisMachine = (npmLimit = 20_000) => ({
    find: (project) => {
        const own = project ? checkFluent({ from: join(project, 'package.json'), runNpm: () => null }) : { installed: false };
        return own.installed ? { ...own, own: true } : checkFluent({ runNpm: () => npmRoot(npmLimit) });
    },
    // Node itself, and no shell: `npx` is a `.cmd` on Windows, which a direct start does not find, and what the model gives as an
    // argument must not be read by a command interpreter. The input is closed: a question that nobody can answer must not wait.
    start: (file, args, run) => {
        const running = execFileAsync(process.execPath, [file, ...args], { ...run, maxBuffer: 10 * 1024 * 1024, windowsHide: true });
        running.child.stdin?.end();
        return running;
    },
    npm: npmSpelling(),
});
/** What a package.json says; nothing, when it is not there or is damaged. */
function saidIn(packageJson) {
    try {
        return Object(JSON.parse(readFileSync(packageJson, 'utf8')));
    }
    catch {
        return {};
    }
}
/** The file that the command `now-sdk` starts, from the package's own `bin`: one file, or a list of commands. */
function commandFile(packageJson) {
    const { bin } = saidIn(packageJson);
    const file = bin !== null && typeof bin === 'object' ? bin['now-sdk'] : bin;
    return typeof file === 'string' && file !== '' ? join(dirname(packageJson), file) : null;
}
/** Does this project name the SDK among its packages? Then it is built with the version that it names, and with no other. */
function namesSdk(project) {
    const { devDependencies, dependencies } = saidIn(join(project, 'package.json'));
    return [devDependencies, dependencies].some((list) => '@servicenow/sdk' in Object(list));
}
/** Why a run ended that the SDK did not end itself. Its lines may stop anywhere then, so this stands before them. */
function cutOff({ killed, signal, code }, timeoutMs) {
    if (killed)
        return `it did not finish within ${timeoutMs / 1000} seconds`;
    if (signal)
        return `it was ended by the signal ${signal}`;
    if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
        return 'it wrote more than 10 MB and was stopped';
    return typeof code === 'string' ? `it could not be started (${code})` : '';
}
/**
 * What the SDK wrote, for an error. Both streams: it writes its errors to stdout, and a warning of Node on stderr must not take their place.
 * It writes full paths, so the folder of the user's account is shortened, and the password of a proxy address is taken out.
 */
const written = ({ stdout, stderr }, first = '') => maskProxiesIn(maskHome([first, stdout, stderr].map((text) => String(text ?? '').trim()).filter(Boolean).join('\n')));
async function runNowSdk(args, timeoutMs, { find, start, npm }, { project, cwd } = {}) {
    const { where, own, notKnown } = find(project);
    if (project && !own && namesSdk(project)) {
        throw new ServiceNowError(`This project names the ServiceNow SDK in its package.json and does not have it yet: run ${npm} install in ${maskPathForShell(project)}`, 'FLUENT_ERROR');
    }
    if (!where) {
        throw new ServiceNowError(notKnown
            ? `${notKnown}. Try once more. Only if it really is missing, install it for your user: ${npm} i -g @servicenow/sdk`
            : `The ServiceNow SDK was not found. Install it for your user: ${npm} i -g @servicenow/sdk`, 'FLUENT_NOT_INSTALLED');
    }
    const file = commandFile(where);
    if (!file) {
        // One that is installed for the user would not be looked at while the project has its own.
        throw new ServiceNowError(own
            ? `The ServiceNow SDK of this project is damaged: run ${npm} install in the project's folder`
            : `The installed ServiceNow SDK does not name its command. Install it again with: ${npm} i -g @servicenow/sdk`, 'FLUENT_ERROR');
    }
    try {
        const { stdout, stderr } = await start(file, args, { timeout: timeoutMs, cwd });
        return { stdout: maskProxiesIn(stdout), stderr: maskProxiesIn(stderr) };
    }
    catch (error) {
        // Not `error.message`: it is the command line, with the folder of the user's account in it.
        throw new ServiceNowError(`now-sdk error: ${written(error, cutOff(error, timeoutMs)) || `it ended with exit code ${error.code}`}`, 'FLUENT_ERROR');
    }
}
/** What `now-sdk init` asks for in a terminal when it is not given, and the option that gives it (application-development/servicenow-sdk/create-application-now-sdk.md). */
const INIT_ANSWERS = [
    { argument: 'name', option: 'appName', question: 'Name of ServiceNow Application' },
    { argument: 'package_name', option: 'packageName', question: 'NPM package name' },
    { argument: 'scope_name', option: 'scopeName', question: 'Scope name' },
    { argument: 'template', option: 'template', question: 'Select a template' },
];
/** The way on from `validate`, in its description and in its refusal: who wanted only a check learns that a build is more than that. */
const INSTEAD_OF_VALIDATE = 'snow_fluent_build reports the errors; it writes into the project and needs WRITE_ENABLED.';
/** What is in the folder of a new project, sorted. A repository without files, and the file that the Finder leaves in each folder it opens, are nothing. */
const filesIn = (folder) => readdirSync(folder).filter((name) => name !== '.git' && name !== '.DS_Store').sort();
export function fluentToolManifest() {
    return [
        {
            name: 'snow_fluent_query',
            description: 'GlideQuery-style fluent query builder. Supports select, where, aggregate (COUNT/AVG/SUM/MIN/MAX), ' +
                'orderBy, limit, and groupBy. Returns records or aggregate results. ' +
                'Example: { table: "incident", where: [["active","=",true],["priority","<",3]], select: ["number","short_description"], limit: 10 }',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident")' },
                    where: {
                        type: 'array',
                        description: 'Array of conditions: [field, operator, value]. Operators: =, !=, >, >=, <, <=, LIKE, STARTSWITH, CONTAINS, IN, NOT IN, ISEMPTY, ISNOTEMPTY',
                        items: {
                            type: 'array',
                            items: {},
                            minItems: 2,
                            maxItems: 3,
                        },
                    },
                    orWhere: {
                        type: 'array',
                        description: 'Array of OR conditions (same format as where)',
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
                        description: 'Return display values instead of internal values (default: false)',
                    },
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_fluent_request_batch',
            description: 'Execute multiple ServiceNow REST API operations in a single HTTP call (the Batch API). ' +
                'Each operation specifies id, method, URL path (relative, with its query) and an optional body; the body is ' +
                'sent Base64 encoded, as the Batch API requires, and each result body comes back decoded (parsed when it is JSON). ' +
                'This tool accepts at most 50 operations. If the platform reached a size or processing limit, the operations it did not ' +
                'process are listed in `unserviced` with a `note`: they have NOT been run.',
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
                                method: { type: 'string', description: 'HTTP method: GET, POST, PATCH, DELETE', enum: ['GET', 'POST', 'PATCH', 'DELETE'] },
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
        },
        {
            name: 'snow_fluent_explain',
            description: 'Run `now-sdk explain <topic>` of the installed ServiceNow SDK to get its documentation on a topic. ' +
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
            description: 'Create a new ServiceNow fluent/now-sdk project for a scoped application, in an empty folder that exists (a `.git` in it does not count). Runs ' +
                '`now-sdk init` of the installed ServiceNow SDK. Ask the user for the names and the template. Before a build the folder needs `npm install`. ' +
                'REQUIRES FLUENT_ENABLED=true and WRITE_ENABLED=true.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Name of the application' },
                    package_name: { type: 'string', description: 'npm package name of the project (e.g., "example-app")' },
                    scope_name: { type: 'string', description: 'Scope of the application: begins with x_<vendor prefix>, at most 18 characters, unique on the instance' },
                    template: {
                        type: 'string',
                        description: 'Structure to start with: base (only what is necessary), or JavaScript or TypeScript, basic or with React',
                        enum: ['base', 'javascript.basic', 'javascript.react', 'typescript.basic', 'typescript.react'],
                    },
                    directory: { type: 'string', description: 'Full path of the empty folder (without it: the folder of the server, which is not empty)' },
                },
                required: ['name', 'package_name', 'scope_name', 'template'],
            },
            gate: 'fluent',
            mutates: true,
            alsoRequires: 'write',
        },
        {
            name: 'snow_fluent_build',
            description: 'Build a ServiceNow fluent/now-sdk project. Runs `now-sdk build` of the ServiceNow SDK that the project has, or of the one installed for the user. ' +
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
            description: `[Unsupported] Validate a ServiceNow fluent/now-sdk project: the ServiceNow SDK has no such command. ${INSTEAD_OF_VALIDATE}`,
            inputSchema: {
                type: 'object',
                properties: {
                    directory: { type: 'string', description: 'Project directory (optional, defaults to cwd)' },
                },
                required: [],
            },
            gate: 'fluent',
            mutates: false,
            // Registered, and always refuses: the SDK has no such command. It stays registered so that a caller is told what reports the errors.
            unsupported: true,
        },
    ];
}
function parseConditions(conditions) {
    return conditions.map(c => {
        if (c.length === 2) {
            return { field: c[0], operator: '=', value: c[1] };
        }
        return { field: c[0], operator: c[1], value: c[2] };
    });
}
function buildEncodedQuery(where, orWhere) {
    const parts = [];
    if (where && where.length > 0) {
        const conditions = parseConditions(where);
        for (const c of conditions) {
            const op = mapOperator(c.operator);
            parts.push(`${c.field}${op}${c.value}`);
        }
    }
    let query = parts.join('^');
    if (orWhere && orWhere.length > 0) {
        const orConditions = parseConditions(orWhere);
        for (const c of orConditions) {
            const op = mapOperator(c.operator);
            query += `^OR${c.field}${op}${c.value}`;
        }
    }
    return query;
}
function mapOperator(op) {
    const operatorMap = {
        '=': '=',
        '!=': '!=',
        '>': '>',
        '>=': '>=',
        '<': '<',
        '<=': '<=',
        'LIKE': 'LIKE',
        'STARTSWITH': 'STARTSWITH',
        'CONTAINS': 'LIKE',
        'IN': 'IN',
        'NOT IN': 'NOT IN',
        'ISEMPTY': 'ISEMPTY',
        'ISNOTEMPTY': 'ISNOTEMPTY',
    };
    return operatorMap[op.toUpperCase()] || '=';
}
// ─── Execution ──────────────────────────────────────────────────────────────
export async function dispatchFluentAction(client, name, args, machine = thisMachine()) {
    switch (name) {
        case 'snow_fluent_query': {
            const table = args.table;
            if (!table)
                throw new ServiceNowError('table is required', 'INVALID_REQUEST');
            const query = buildEncodedQuery(args.where, args.orWhere);
            const limit = Math.min(args.limit || 20, 200);
            const displayValue = args.displayValue ? 'true' : 'false';
            // Aggregate query path
            if (args.aggregate) {
                const aggType = args.aggregate.toUpperCase();
                const params = new URLSearchParams();
                if (query)
                    params.set('sysparm_query', query);
                params.set('sysparm_count', 'true');
                if (args.groupBy) {
                    params.set('sysparm_group_by', args.groupBy);
                }
                if (aggType !== 'COUNT' && args.aggregateField) {
                    params.set(`sysparm_${aggType.toLowerCase()}`, 'true');
                    params.set('sysparm_avg_fields', args.aggregateField);
                    params.set('sysparm_sum_fields', args.aggregateField);
                    params.set('sysparm_min_fields', args.aggregateField);
                    params.set('sysparm_max_fields', args.aggregateField);
                }
                const result = await client.runAggregateQuery(table, args.groupBy || '', aggType, query || undefined);
                return {
                    type: 'aggregate',
                    operation: aggType,
                    field: args.aggregateField || null,
                    groupBy: args.groupBy || null,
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
            });
            // Apply display value if requested
            if (args.displayValue) {
                // Re-query with display_value parameter
                const params = new URLSearchParams();
                if (query)
                    params.set('sysparm_query', query);
                if (fields)
                    params.set('sysparm_fields', fields);
                params.set('sysparm_limit', limit.toString());
                params.set('sysparm_display_value', displayValue);
                params.set('sysparm_exclude_reference_link', 'true');
                if (orderBy) {
                    if (orderBy.startsWith('-')) {
                        params.set('sysparm_query', (query ? query + '^' : '') + 'ORDERBYDESC' + orderBy.substring(1));
                    }
                    else {
                        params.set('sysparm_query', (query ? query + '^' : '') + 'ORDERBY' + orderBy);
                    }
                }
                // Use queryRecords with display_value — need to pass through display_value parameter
                // For now, return raw values with a note
                return {
                    type: 'select',
                    table,
                    count: result.count,
                    records: result.records,
                    query: query || null,
                    fields: args.select || 'all',
                };
            }
            return {
                type: 'select',
                table,
                count: result.count,
                records: result.records,
                query: query || null,
                fields: args.select || 'all',
            };
        }
        case 'snow_fluent_request_batch': {
            requireWrite();
            const operations = args.operations;
            if (!operations || !Array.isArray(operations) || operations.length === 0) {
                throw new ServiceNowError('operations array is required', 'INVALID_REQUEST');
            }
            if (operations.length > 50) {
                throw new ServiceNowError('Maximum 50 operations per batch', 'INVALID_REQUEST');
            }
            // Check for write operations
            const hasWrites = operations.some((op) => op.method !== 'GET');
            if (hasWrites) {
            }
            const result = await client.batchRequest(operations);
            return result;
        }
        case 'snow_fluent_script_exec': {
            requireScripting();
            // Retired by ARC-04-S08, same reason as snow_deploy_background_script_exec: it called
            // client.executeScript, which posted to sys_script_execution — an endpoint that does
            // not exist. Registered, gated, and failing before any HTTP.
            throw new ServiceNowError('Server-side script execution has no supported REST endpoint on this instance. Run the '
                + 'script in System Definition > Scripts - Background, or author it as a Fix Script '
                + '(sys_script_fix) and run it from the UI.', 'UNSUPPORTED_ON_THIS_INSTANCE');
        }
        case 'snow_fluent_explain': {
            const topic = args.topic;
            if (!topic)
                throw new ServiceNowError('topic is required', 'INVALID_REQUEST');
            const result = await runNowSdk(['explain', topic], 30000, machine);
            return { topic, output: result.stdout, stderr: result.stderr || undefined };
        }
        case 'snow_fluent_init': {
            requireFluent();
            requireWrite();
            const answers = INIT_ANSWERS.map((a) => ({ ...a, value: String(args[a.argument] ?? '').trim() }));
            const missing = answers.filter((a) => a.value === '');
            if (missing.length > 0) {
                throw new ServiceNowError(`Missing: ${missing.map((a) => a.argument).join(', ')}. The SDK would ask for this in a terminal `
                    + `(${missing.map((a) => `"${a.question}"`).join(', ')}), and a tool cannot answer. Nothing was started.`, 'INVALID_REQUEST');
            }
            // `init` creates the application in the current directory. What it does with files that are there is not documented, so there are none.
            const folder = resolve(args.directory ?? '');
            if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
                throw new ServiceNowError('There is no folder at `directory`. Create it first, and give its full path. Nothing was started.', 'INVALID_REQUEST');
            }
            const standing = filesIn(folder);
            if (standing.length > 0) {
                throw new ServiceNowError(`The folder is not empty (${[...standing.slice(0, 3), ...(standing.length > 3 ? ['…'] : [])].join(', ')}), and init runs only in `
                    + 'an empty one. Give the full path of an empty folder in `directory`. Nothing was started.', 'INVALID_REQUEST');
            }
            try {
                // `--option=value`: a value that begins with a dash is not read as an option.
                const result = await runNowSdk(['init', ...answers.map((a) => `--${a.option}=${a.value}`)], 60000, machine, { cwd: folder });
                // A name that the SDK refuses is written as an error, with exit code 0 (@servicenow/sdk-cli 4.15.0, dist/command/init/index.js).
                const said = written(result);
                if (/^\[now-sdk\] ERROR:/m.test(said) || !existsSync(join(folder, 'package.json'))) {
                    throw new ServiceNowError(`now-sdk error: ${said || 'it ended without an error and created no project'}`, 'FLUENT_ERROR');
                }
                return { action: 'project_initialized', name: args.name, output: result.stdout, stderr: result.stderr || undefined };
            }
            catch (error) {
                // The folder was empty. What stands in it now would stop the next `init`, and deleting it is for the user.
                if (error instanceof ServiceNowError && filesIn(folder).length > 0) {
                    throw new ServiceNowError(`${error.message}\nThe run left a part of a project in the folder; empty the folder before you try again.`, error.code);
                }
                throw error;
            }
        }
        case 'snow_fluent_build': {
            requireFluent();
            requireWrite();
            // `now-sdk build <source>` (application-development/servicenow-sdk/servicenow-sdk-cli-commands.md): the folder is the argument.
            // `--directory` is an option the command does not know and ignores, so the server's own folder was built. From the root,
            // so that no name of a folder is read as an option.
            const folder = resolve(args.directory ?? '');
            const result = await runNowSdk(['build', ...(args.directory ? [folder] : [])], 120000, machine, { project: folder });
            return { action: 'build_completed', output: result.stdout, stderr: result.stderr || undefined };
        }
        case 'snow_fluent_validate': {
            requireFluent();
            throw new ServiceNowError(`The ServiceNow SDK has no validate command. ${INSTEAD_OF_VALIDATE}`, 'UNSUPPORTED_ON_THIS_INSTANCE');
        }
        default:
            return null;
    }
}
