// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Orchestration tools — define and run multi-step playbooks.
 * A playbook chains tool calls: each step can take values from the steps before it, and can depend on them.
 * Requires NOW_ASSIST_ENABLED (Tier AI). A step's own tool asks for its own flags.
 *
 * ARC-09-C333: a playbook follows only what it understands. Every step is checked before the first one runs, in the
 * dry run too, because a playbook that stops half way has already written. Until then a reference that found nothing
 * became an empty text, a condition nobody could read counted as true, and a tool that does not exist showed only
 * when its turn came.
 */
import { switchesFor } from '../utils/table-family.js';
import { auditCall } from '../audit/line.js';
import { currentInstance } from '../servicenow/context.js';
import { ServiceNowError } from '../utils/errors.js';
import { evaluateGate, gateError, requireNowAssist } from '../utils/permissions.js';
import { beginStep } from '../servicenow/stored-values.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { refuseUndeclared, typedArguments } from './arguments.js';
import { listAnswer } from '../utils/list-page.js';
const STEP_KEYS = ['tool_name', 'args_template', 'condition', 'on_error'];
const ON_ERROR = ['stop', 'skip', 'continue'];
const ARGS_HELP = 'The arguments of the tool. A value can be, or can hold, {{context.name}} or {{steps[0].result.records[0].sys_id}}, '
    + 'where the step stands before this one. A value that is one reference keeps its type; one that finds nothing is an error of the step. '
    + 'A reference field of a record (its group, its caller) is handed on as its sys_id. '
    + 'A value of a step that holds a ^ is not put into a longer `query` or `url`: there it would be conditions of its own.';
const CONDITION_FORM = 'one comparison (==, !=, >, <, >=, <=) or one reference, where each side is a reference such as context.count or '
    + 'steps[0].result.count, a number, true, false, null (an empty value) or a text in quotes';
const CONDITION_HELP = `The step runs only when this holds: ${CONDITION_FORM}.`;
export function orchestrationToolManifest() {
    return [
        {
            name: 'snow_orch_playbook_add',
            description: 'Check a playbook (ordered steps that chain tool calls) and return its definition (requires NOW_ASSIST_ENABLED). '
                + 'Nothing is stored on the instance: keep the definition and pass it to snow_orch_playbook_exec as `playbook`.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Playbook name' },
                    description: { type: 'string', description: 'Playbook description' },
                    steps: {
                        type: 'array',
                        description: 'Ordered list of playbook steps',
                        items: {
                            type: 'object',
                            properties: {
                                tool_name: { type: 'string', description: 'Name of the tool to invoke' },
                                args_template: { type: 'object', description: ARGS_HELP },
                                condition: { type: 'string', description: CONDITION_HELP },
                                on_error: { type: 'string', enum: ['stop', 'skip', 'continue'], description: 'Error handling: stop (default), skip this step, or continue to next' },
                            },
                            required: ['tool_name', 'args_template'],
                        },
                    },
                },
                required: ['name', 'description', 'steps'],
            },
            gate: 'now_assist',
            mutates: false,
        },
        {
            name: 'snow_orch_playbook_exec',
            description: 'Execute a playbook step by step, passing results forward to later steps (requires NOW_ASSIST_ENABLED). '
                + 'Show the dry run first; the approval covers the writes that it lists and no other. '
                + 'The whole playbook is checked before its first step: a tool, reference or condition that is not understood is refused and nothing is sent. '
                + 'A step whose writes stored a cut value, or whose result carries a warning, shows it on the step (`warnings`, tagged with the step) '
                + 'and on the playbook result; under on_error "stop" (the default) the playbook halts there and says so in halted_at_step / halt_reason.',
            inputSchema: {
                type: 'object',
                properties: {
                    playbook: {
                        type: 'object',
                        description: 'Playbook object with name, description, and steps array',
                        properties: {
                            name: { type: 'string' },
                            description: { type: 'string' },
                            steps: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        tool_name: { type: 'string' },
                                        args_template: { type: 'object', description: ARGS_HELP },
                                        condition: { type: 'string', description: CONDITION_HELP },
                                        on_error: {
                                            type: 'string', enum: ['stop', 'skip', 'continue'],
                                            description: '"stop" (the default) ends the playbook after a step that fails or that returns a warning, '
                                                + 'such as a write that stored a cut value; "skip" and "continue" go on to the next step.',
                                        },
                                    },
                                    required: ['tool_name', 'args_template'],
                                },
                            },
                        },
                        required: ['steps'],
                    },
                    context: { type: 'object', description: 'Initial context key-value pairs available to all steps' },
                    dry_run: { type: 'boolean', description: 'Preview execution plan without invoking tools (default true)' },
                },
                required: ['playbook'],
            },
            gate: 'now_assist',
            mutates: true,
        },
        {
            name: 'snow_orch_playbooks_index',
            description: 'List the active Workflow Studio actions of the instance itself (sys_hub_action_type_definition). '
                + 'They are not playbooks of this server, which stores none.',
            inputSchema: {
                type: 'object',
                properties: {
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
const ORCHESTRATION_TOOL_NAMES = new Set([
    'snow_orch_playbook_add', 'snow_orch_playbook_exec', 'snow_orch_playbooks_index',
]);
const refuse = (what, details) => { throw new ServiceNowError(`${what} Nothing was sent.`, 'INVALID_REQUEST', details); };
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Everything between two pairs of braces. A brace inside them is no part of a reference, so such a text is left over and refused. */
const BRACES = /\{\{([^{}]*)\}\}/g;
function parseReference(text) {
    const m = /^(?:context|steps\[(\d+)\]\.result)((?:\.[\w-]+|\[\d+\])+)$/.exec(text.trim());
    return m && { text: text.trim(), ...(m[1] === undefined ? {} : { step: Number(m[1]) }), path: m[2].match(/[\w-]+/g) };
}
const notUnderstood = (text, where) => refuse(`${where}: ${text} is not understood. A reference is {{context.name}} or {{steps[0].result.records[0].sys_id}}; `
    + 'a text that holds {{ }} of its own goes into context and is passed as {{context.name}}.');
/** The reference in `text`, or a refusal. Step `i` can take a value only from a step before it. */
function referenceOf(text, i, where) {
    const ref = parseReference(text);
    if (!ref)
        return notUnderstood(`{{${text}}}`, where);
    if (ref.step !== undefined && ref.step >= i)
        refuse(`${where}: {{${ref.text}}} is a value of step ${ref.step}, which does not come before step ${i}.`);
    return ref;
}
/** Every reference below `value`, held against what the tool understands. */
function checkReferences(value, i, where) {
    if (typeof value === 'string') {
        for (const m of value.matchAll(BRACES))
            referenceOf(m[1], i, where);
        const odd = value.includes('{{{') ? value.slice(value.indexOf('{{{')) : value.replace(BRACES, '');
        if (odd.includes('{{'))
            notUnderstood(`"${odd.slice(odd.indexOf('{{'), odd.indexOf('{{') + 60)}"`, where);
    }
    else if (Array.isArray(value))
        value.forEach((v, n) => checkReferences(v, i, `${where}[${n}]`));
    else if (isObject(value)) {
        for (const [key, v] of Object.entries(value)) {
            if (key.includes('{{'))
                refuse(`${where}: a reference stands in the name "${key}"; only a value can hold one.`);
            checkReferences(v, i, `${where}.${key}`);
        }
    }
}
const SIDE = String.raw `\{\{[^{}]*\}\}|"[^"]*"|'[^']*'|[^\s"'{}=!<>&|]+`;
const CONDITION = new RegExp(`^\\s*(${SIDE})\\s*(?:(==|!=|>=|<=|>|<)\\s*(${SIDE})\\s*)?$`);
function checkCondition(text, i, where) {
    const no = () => refuse(`${where}: ${JSON.stringify(text)} is not understood. A condition is ${CONDITION_FORM}.`);
    const m = typeof text === 'string' ? CONDITION.exec(text) : null;
    if (!m)
        return no();
    const side = (word) => {
        if (word.startsWith('{{'))
            return { ref: referenceOf(word.slice(2, -2), i, where) };
        if (/^["']/.test(word))
            return word.includes('{{') ? no() : { value: word.slice(1, -1) };
        if (word === 'true' || word === 'false')
            return { value: word === 'true' };
        if (word === 'null')
            return { value: '' };
        if (/^-?\d+(?:\.\d+)?$/.test(word))
            return { value: Number(word) };
        return parseReference(word) ? { ref: referenceOf(word, i, where) } : no();
    };
    const condition = { text: text, left: side(m[1]) };
    if (m[2] === undefined)
        return 'ref' in condition.left ? condition : no();
    condition.op = m[2];
    condition.right = side(m[3]);
    if (!['==', '!='].includes(m[2]) && [condition.left, condition.right].some((x) => 'value' in x && asNumber(x.value) === null))
        return no();
    return condition;
}
/**
 * Every gate of `tool` that is closed here, and every switch of the table that its arguments name (ARC-09-C341): the tool asks for that itself, when earlier steps have
 * written. A gate names one flag at a time, so each is taken as open and the gate is asked again.
 */
function closedGates(tool, families) {
    const flags = { ...currentInstance().effectiveFlags };
    const closed = [];
    // The import asks for the switch of its table alone: rows of another table than the CMDB's need no switch of the CMDB.
    const own = tool.name === 'snow_deploy_cmdb_data_import' ? ['write'] : [tool.gate, tool.alsoRequires ?? 'none'];
    for (const gate of [...own, ...families]) {
        for (let held = evaluateGate(gate, tool.mutates, flags); !held.ok; held = evaluateGate(gate, tool.mutates, flags)) {
            closed.push(held);
            if (!held.missing?.length)
                break;
            for (const flag of held.missing)
                flags[flag] = 'true';
        }
    }
    return closed;
}
const flagsOf = (closed) => [...new Set(closed.flatMap((held) => held.missing ?? []))];
/** The arguments with what the context of the call holds: only what an earlier step gives is not known yet. A reference that finds nothing stays as it is. */
function withContext(value, context) {
    if (typeof value === 'string') {
        const held = (text) => { const ref = parseReference(text); return ref && ref.step === undefined ? valueAt(context, ref.path) : undefined; };
        // A text that is one reference is what the context holds, also a list or an object.
        const whole = /^\s*\{\{([^{}]*)\}\}\s*$/.exec(value);
        if (whole)
            return held(whole[1]) ?? value;
        return value.replace(/\{\{([^{}]*)\}\}/g, (all, text) => { const found = held(text); return found === undefined || typeof found === 'object' ? all : String(found); });
    }
    if (Array.isArray(value))
        return value.map((one) => withContext(one, context));
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, withContext(one, context)])) : value;
}
/**
 * The steps, each of them checked. Called before anything is sent, so what it refuses has changed nothing: a tool that
 * does not exist, cannot work over REST, would move the session to another instance or is a playbook itself; an argument
 * that the tool does not declare, or of another type; a reference or a condition that is not understood. A flag that a step needs and that is
 * off is for the caller to decide on: a run is refused, and a dry run shows the plan with a mark on the step.
 */
async function checkPlaybook(steps, context = {}) {
    if (!Array.isArray(steps) || steps.length === 0)
        return refuse('steps must be a list with at least one step.');
    const { toolByName } = await import('./index.js'); // the two modules need each other, so not at the top
    return steps.map((step, i) => {
        const at = `steps[${i}]`;
        if (!isObject(step))
            return refuse(`${at} is not an object.`);
        const odd = Object.keys(step).filter((k) => !STEP_KEYS.includes(k));
        if (odd.length > 0)
            refuse(`${at} takes ${STEP_KEYS.join(', ')}, and not ${odd.join(', ')}.`);
        const { tool_name: name, args_template: args, condition, on_error: onError = 'stop' } = step;
        const tool = typeof name === 'string' ? toolByName(name) : undefined;
        if (!tool)
            return refuse(name === undefined ? `${at}.tool_name is missing.` : `${at}: there is no tool ${JSON.stringify(name)}.`);
        if (tool.name === 'snow_orch_playbook_exec')
            refuse(`${at}: a playbook cannot run another playbook; put its steps here.`);
        if (tool.sessionMutates)
            refuse(`${at}: ${tool.name} would send the steps after it to another instance; switch before the playbook starts.`);
        if (tool.unsupported)
            refuse(`${at}: ${tool.name} always refuses. ${tool.description.replace(/^\[Unsupported\] /, '')}`);
        if (!isObject(args))
            return refuse(`${at}.args_template must be an object.`);
        if (!ON_ERROR.includes(onError))
            refuse(`${at}.on_error is ${ON_ERROR.join(', ')}, and not ${JSON.stringify(onError)}.`);
        try {
            refuseUndeclared(tool, args);
            typedArguments(tool, args, true);
        }
        catch (err) {
            if (err instanceof ServiceNowError)
                err.message = `${at}: ${err.message}`;
            throw err;
        }
        checkReferences(args, i, `${at}.args_template`);
        const { families, later } = switchesFor(tool.name, withContext(args, context));
        return {
            tool, tool_name: tool.name, args_template: args, on_error: onError, closed: closedGates(tool, families), ...(later ? { later } : {}),
            ...(condition === undefined || condition === '' ? {} : { when: checkCondition(condition, i, `${at}.condition`) }),
        };
    });
}
/**
 * The value at `path`, own parts only: `context.constructor` is nothing that anybody put there. A column that was asked for through a reference is ONE key
 * that holds the dot, and the reference can stand beside it (`user` and `user.name`, `markdown/api-reference/rest-api-explorer/c_RESTAPI.md:218-243`), so the
 * longest name is tried first.
 */
function valueAt(at, path) {
    if (path.length === 0)
        return at;
    if (typeof at !== 'object' || at === null)
        return undefined;
    for (let parts = path.length; parts > 0; parts -= 1) {
        const key = path.slice(0, parts).join('.');
        const found = Object.hasOwn(at, key) ? valueAt(at[key], path.slice(parts)) : undefined;
        if (found !== undefined)
            return found;
    }
    return undefined;
}
/** A reference field as an instance answers it: the sys_id, and beside it the link or the name (`markdown/api-reference/rest-apis/c_TableAPI.md:822-829`). */
const isReferenceField = (v) => isObject(v) && Object.hasOwn(v, 'value') && Object.keys(v).every((key) => ['link', 'value', 'display_value'].includes(key));
/**
 * What a step answered, ready to be handed on: a reference field stands for its sys_id, in a whole record too. Until then the next step sent the object with
 * the link, and the group, the caller or the CI of the new record was whatever the instance made of it.
 */
function plainValues(v) {
    if (isReferenceField(v))
        return v.value;
    if (Array.isArray(v))
        return v.map(plainValues);
    return isObject(v) ? Object.fromEntries(Object.entries(v).map(([key, x]) => [key, plainValues(x)])) : v;
}
const handedOn = (ref, look) => (ref.step === undefined ? look(ref) : plainValues(look(ref)));
const kindOf = (v) => (v === null ? 'empty (null)' : Array.isArray(v) ? `a list of ${v.length}` : 'an object');
/** What stands in a dry run for a value that a step has yet to give. */
const knownAfter = (step) => `(known after step ${step})`;
/**
 * ARC-09-C382 — a value of a step, put into a longer query or address. Whoever can write that record could otherwise add conditions,
 * and choose the record that a later step changes. Refused and not escaped: many tools take `query` as a search word and double the ^
 * themselves, and an address is decoded by the instance. In an address the other signs are encoded, so that a value stays one value.
 */
function putInside(where, ref, found) {
    if (ref.step === undefined || found === knownAfter(ref.step))
        return found;
    if (found.includes('^')) {
        throw new ServiceNowError(`{{${ref.text}}} holds a ^, which would add conditions of its own to this ${where}. Look for the record by its sys_id.`, 'INVALID_REQUEST');
    }
    return where === 'url' ? encodeURIComponent(found) : found;
}
/** The arguments of a step with their references filled in, where `query` and the `url` of an operation of a batch are a search. */
function argumentsOf({ tool_name: tool, args_template: args }, look) {
    return Object.fromEntries(Object.entries(args).map(([key, value]) => {
        if (tool === 'snow_fluent_request_batch' && key === 'operations' && Array.isArray(value)) {
            return [key, value.map((op) => (isObject(op) ? Object.fromEntries(Object.entries(op).map(([k, v]) => [k, fillIn(v, look, k === 'url' ? k : undefined)])) : fillIn(op, look)))];
        }
        return [key, fillIn(value, look, key === 'query' ? key : undefined)];
    }));
}
/** `value` with its references filled in. One that is the whole value keeps its type; one inside a text has to be text, a number or true or false. */
function fillIn(value, look, where) {
    if (typeof value === 'string') {
        const whole = /^\{\{([^{}]*)\}\}$/.exec(value);
        if (whole)
            return handedOn(parseReference(whole[1]), look);
        return value.replace(BRACES, (_all, text) => {
            const ref = parseReference(text);
            const found = look(ref);
            if (ref.step !== undefined && isReferenceField(found)) {
                const names = ['value', 'display_value'].filter((key) => Object.hasOwn(found, key)).map((key) => `{{${ref.text}.${key}}}`);
                throw new ServiceNowError(`{{${ref.text}}} is a reference field, and a text is needed here: name ${names.join(' or ')}.`, 'INVALID_REQUEST');
            }
            if (typeof found === 'object') {
                throw new ServiceNowError(`{{${text.trim()}}} is ${kindOf(found)}, and a text is needed here: name the value in it that you want.`, 'INVALID_REQUEST');
            }
            return where ? putInside(where, ref, String(found)) : String(found);
        });
    }
    if (Array.isArray(value))
        return value.map((v) => fillIn(v, look));
    if (isObject(value))
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillIn(v, look)]));
    return value;
}
/** A number, or a text that is written as one. Up to 15 digits: a longer one, such as a sys_id of digits, would lose some of them. */
const asNumber = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d{1,15}(?:\.\d+)?$/.test(v) ? Number(v) : null);
/** An instance answers numbers, true and false as text, so a side that is one of them is compared with what the other side says. */
function isSame(a, b) {
    if (typeof a === 'boolean' || typeof b === 'boolean')
        return String(a) === String(b);
    if (typeof a === 'number' || typeof b === 'number')
        return asNumber(a) !== null && asNumber(a) === asNumber(b);
    return a === b;
}
/** Whether a condition holds, with both sides as they were compared. */
function decide(when, look) {
    const valueOf = (side) => {
        if (!('ref' in side))
            return side.value;
        const found = handedOn(side.ref, look) ?? '';
        if (when.op && typeof found === 'object') {
            throw new ServiceNowError(`${side.ref.text} is ${kindOf(found)} and cannot be compared: name the value in it that you want.`, 'INVALID_REQUEST');
        }
        return found;
    };
    const left = valueOf(when.left);
    if (!when.op) {
        if (typeof left === 'object')
            return { text: when.text, value: kindOf(left), met: !Array.isArray(left) || left.length > 0 };
        return { text: when.text, value: left, met: !['', 'false', '0'].includes(String(left)) };
    }
    const right = valueOf(when.right);
    const said = { text: when.text, left, op: when.op, right };
    if (when.op === '==' || when.op === '!=')
        return { ...said, met: isSame(left, right) === (when.op === '==') };
    const [x, y] = [asNumber(left), asNumber(right)];
    if (x === null || y === null) {
        throw new ServiceNowError(`The condition ${when.text} needs two numbers and has ${JSON.stringify(left)} and ${JSON.stringify(right)}.`, 'INVALID_REQUEST');
    }
    return { ...said, met: when.op === '>' ? x > y : when.op === '<' ? x < y : when.op === '>=' ? x >= y : x <= y };
}
export async function dispatchOrchestrationAction(client, name, args) {
    if (!ORCHESTRATION_TOOL_NAMES.has(name))
        return null;
    switch (name) {
        case 'snow_orch_playbook_add': {
            requireNowAssist();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            if (!args.description)
                throw new ServiceNowError('description is required', 'INVALID_REQUEST');
            await checkPlaybook(args.steps);
            return {
                message: 'The playbook was checked, and nothing was stored on the instance: this server keeps no playbooks. '
                    + 'Keep the definition and pass it to snow_orch_playbook_exec as `playbook`.',
                definition: { name: args.name, description: args.description, steps: args.steps },
            };
        }
        case 'snow_orch_playbook_exec': {
            requireNowAssist();
            const context = args.context ?? {};
            const steps = await checkPlaybook(args.playbook?.steps, context);
            const dryRun = args.dry_run !== false;
            const blocked = steps.findIndex((step) => step.closed.length > 0);
            if (!dryRun && blocked >= 0) {
                // The preset that it names has to open this tool too, or the next try is refused for the playbook itself.
                // With preset custom the command names switches and no preset, and NOW_ASSIST is on already.
                const missing = flagsOf(steps.flatMap((step) => step.closed));
                const refusal = gateError({ ...steps[blocked].closed[0], missing: currentInstance().preset === 'custom' ? missing : [...missing, 'NOW_ASSIST_ENABLED'] });
                refusal.message = `Nothing was sent. steps[${blocked}] (${steps[blocked].tool_name}): ${refusal.message}`;
                throw refusal;
            }
            const stepResults = [];
            let halted;
            const { routeToolInvocation } = await import('./index.js');
            for (const [i, step] of steps.entries()) {
                const onError = step.on_error;
                // A step that the dry run would send has no result yet: its values are known after it, and a condition on them is decided then.
                const laterThan = (ref) => ref.step !== undefined && stepResults[ref.step]?.status === 'dry_run';
                const look = (ref) => {
                    if (laterThan(ref))
                        return knownAfter(ref.step);
                    const from = ref.step === undefined ? undefined : stepResults[ref.step];
                    const found = valueAt(ref.step === undefined ? context : from?.result, ref.path);
                    if (found !== undefined)
                        return found;
                    const why = from?.status === 'skipped' ? `: step ${ref.step} was skipped` : from?.status === 'error' ? `: step ${ref.step} failed` : '';
                    throw new ServiceNowError(`{{${ref.text}}} finds nothing${why}.`, 'INVALID_REQUEST');
                };
                let condition;
                let resolvedArgs;
                try {
                    if (step.when) {
                        const open = [step.when.left, step.when.right].flatMap((x) => (x && 'ref' in x && laterThan(x.ref) ? [x.ref.step] : []));
                        condition = open.length > 0 ? { text: step.when.text, decided: `(decided after step ${Math.max(...open)})` } : decide(step.when, look);
                        if (condition.met === false) {
                            stepResults.push({
                                step_index: i, tool_name: step.tool_name, status: 'skipped', condition, result: null, error: `Condition not met: ${step.when.text}`,
                            });
                            continue;
                        }
                    }
                    resolvedArgs = argumentsOf(step, look);
                }
                catch (err) {
                    stepResults.push({
                        step_index: i, tool_name: step.tool_name, status: 'error', ...(condition ? { condition } : {}),
                        error: `${err instanceof Error ? err.message : String(err)} This step sent nothing.`,
                    });
                    if (onError === 'stop') {
                        halted = { step: i, reason: `Step ${i} (${step.tool_name}) sent nothing: ${err instanceof Error ? err.message : String(err)}` };
                        break;
                    }
                    continue;
                }
                if (dryRun) {
                    const off = flagsOf(step.closed);
                    stepResults.push({
                        step_index: i, tool_name: step.tool_name, status: 'dry_run', writes: step.tool.mutates, ...(condition ? { condition } : {}),
                        ...(off.length > 0 ? { not_allowed: `needs ${off.join(' and ')}, which ${off.length > 1 ? 'are' : 'is'} off on this instance` } : {}),
                        ...(step.later ? { not_checked: 'What this step writes is known only when it runs, and so is whether the switch for it is on.' } : {}),
                        result: { resolved_args: resolvedArgs },
                    });
                    continue;
                }
                // Execute the step. `beginStep` marks where this step's writes start, so a cut value is
                // attributed to the step that stored it rather than arriving on the playbook with no owner.
                const scope = beginStep(client);
                const startTime = Date.now();
                let result;
                let failure;
                let failed = false;
                try {
                    result = await routeToolInvocation(client, step.tool_name, resolvedArgs);
                }
                catch (err) {
                    failed = true;
                    failure = err;
                }
                // Whether the step returned or threw: a tool that wrote and then failed has still written.
                const cuts = scope ? await scope.end({ step: i, tool: step.tool_name, answer: result }) : [];
                const withCuts = cuts.length > 0 ? { warnings: cuts } : {};
                const ms = Date.now() - startTime;
                // ARC-09-C342: now, and not with the line of the playbook, so that a run that dies half way has left the lines of its writes.
                auditCall({
                    runtime: currentInstance(), tool: step.tool, args: resolvedArgs, ms, calledBy: name, warnings: cuts,
                    ...(failed ? { error: failure } : { answer: result }),
                });
                if (failed) {
                    stepResults.push({
                        step_index: i,
                        tool_name: step.tool_name,
                        status: 'error',
                        ...(condition ? { condition } : {}),
                        error: failure instanceof ServiceNowError ? failure.message : String(failure),
                        ...withCuts,
                        duration_ms: ms,
                    });
                    if (failure instanceof ServiceNowError && failure.code === 'AUTHENTICATION_FAILED') {
                        // Whatever on_error says: the next step would sign in with the same credentials, and enough of that locks the account.
                        halted = { step: i, reason: `Step ${i} (${step.tool_name}) was refused at the sign-in, so no step after it was tried.` };
                        break;
                    }
                    if (onError === 'stop') {
                        halted = { step: i, reason: `Step ${i} (${step.tool_name}) failed: ${failure instanceof ServiceNowError ? failure.message : String(failure)}` };
                        break;
                    }
                    // 'skip' and 'continue' both move to the next step
                    continue;
                }
                stepResults.push({
                    step_index: i,
                    tool_name: step.tool_name,
                    status: 'executed',
                    ...(condition ? { condition } : {}),
                    result,
                    ...withCuts,
                    duration_ms: ms,
                });
                // `stop` means "do not go on past a step that did not do what was asked". A write that stored
                // less than it was sent did not, the playbook cannot take it back, and the next step usually
                // builds on the record that was just written. A warning the tool put on its own result counts
                // the same way. `continue` and `skip` go on, with the warning on the step.
                if (Array.isArray(result?.warnings) && result.warnings.some((w) => w?.code === 'AUTHENTICATION_FAILED')) {
                    // A step that tells its items one by one does not throw, and the next one would sign in with the same credentials all the same.
                    halted = { step: i, reason: `Step ${i} (${step.tool_name}) was refused at the sign-in, so no step after it was tried.` };
                    break;
                }
                const ownWarnings = Array.isArray(result?.warnings) ? result.warnings.length : 0;
                if (onError === 'stop' && (cuts.length > 0 || ownWarnings > 0)) {
                    halted = {
                        step: i,
                        reason: `Step ${i} (${step.tool_name}) ${cuts.some((w) => w.code === 'VALUE_TRUNCATED') ? 'stored a cut value'
                            : cuts.length > 0 ? 'did not store everything as it was sent' : 'returned a warning'}; `
                            + 'on_error "stop" does not run the steps after it. Set on_error to "continue" for a step whose warning is acceptable.',
                    };
                    break;
                }
            }
            const notTried = steps.slice(stepResults.length).map((s, n) => ({ step_index: stepResults.length + n, tool_name: s.tool_name }));
            return {
                playbook_name: args.playbook.name || 'unnamed',
                instance: currentInstance().label,
                dry_run: dryRun,
                total_steps: steps.length,
                executed: stepResults.filter(s => s.status === 'executed').length,
                skipped: stepResults.filter(s => s.status === 'skipped').length,
                errors: stepResults.filter(s => s.status === 'error').length,
                ...(halted ? { halted_at_step: halted.step, halt_reason: halted.reason } : {}),
                ...(notTried.length > 0 ? { not_tried: notTried } : {}),
                steps: stepResults,
            };
        }
        case 'snow_orch_playbooks_index': {
            const limit = args.limit || 25;
            const resp = await client.queryRecords({
                table: 'sys_hub_action_type_definition',
                query: 'active=true',
                unasked: activeUnasked(),
                limit,
                fields: 'sys_id,name,description,active,sys_updated_on',
            });
            return listAnswer(resp, 'actions');
        }
        default:
            return null;
    }
}
