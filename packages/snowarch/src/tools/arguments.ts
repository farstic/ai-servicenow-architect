// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C121 — the arguments a tool declares are the only ones it takes.
 *
 * The server passed `arguments` to the router unchecked and every handler read only the names it knew, so an
 * argument a tool does not declare vanished and the caller believed it had acted: on rc.3,
 * `snow_atf_atf_tests_index { "query": … }` answered the 20 active tests. Measured on the 399 schemas, none was
 * closed, and on eight create tools that set `active: true` themselves one undeclared `active: false` made a
 * live record — the worst a scheduled report that mails its recipients.
 *
 * So the check is ONE place, the router, before any request: an argument the schema does not declare is refused
 * with INVALID_REQUEST, naming it and the declared ones. Every schema is advertised closed
 * (`additionalProperties: false`), so a caller can see the rule as well as meet it. An object argument that
 * declares its own properties is closed and checked one level down; an object that declares none is a map of
 * columns (`fields`, `variables`) and stays open. The items of a list are checked where their schema declares properties
 * (ARC-09-C383): a property was made without its `type`, and the answer counted it as written.
 *
 * A per-call `instance` was ignored silently by ARC-04-S08's choice, because it was never offered. It is refused
 * too, with its own message: a write the caller believes goes to another instance would land on this one, which
 * is worse than a refusal.
 *
 * ARC-09-C336 — and of the type that it declares. `active: "false"` is a text, `args.active !== false` holds, and an
 * ACTIVE record was made; `offset: "100"` plus 100 was "100100", and the rest of the list was never read. So "false" is
 * handed on as false and "100" as 100, and what fits no declared type is refused. A value that is none of a declared
 * list (`enum`) is refused by its tool, which can say why (tests/tools/argument-types.test.ts holds every tool to it).
 */
import { currentInstanceOrNull } from '../servicenow/context.js';
import { ServiceNowError } from '../utils/errors.js';
import type { ToolDefinition } from './types.js';

type Schema = Record<string, unknown>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** The properties an object schema declares, or null when it declares none (a map, which stays open). */
function declaredProperties(schema: unknown): Record<string, unknown> | null {
  if (!isObject(schema) || !isObject(schema.properties)) return null;
  return schema.properties;
}

/** An object argument that declares its own properties: closed, and checked one level down. */
const declaresItsOwn = (schema: unknown): boolean => isObject(schema) && schema.type === 'object' && declaredProperties(schema) !== null;

/** A list whose items declare their own properties. */
const listsItsOwn = (schema: unknown): boolean => isObject(schema) && schema.type === 'array' && declaresItsOwn(schema.items);

/** `schema` closed at the top, and below for each object and each item of a list that declares its own properties. A copy. */
export function closeSchema(schema: Schema): Schema {
  const props = declaredProperties(schema);
  if (!props) return { ...schema, additionalProperties: false };
  const closed = Object.fromEntries(Object.entries(props).map(([key, prop]) => {
    if (declaresItsOwn(prop)) return [key, closeSchema(prop as Schema)];
    return [key, listsItsOwn(prop) ? { ...(prop as Schema), items: closeSchema((prop as Schema).items as Schema) } : prop];
  }));
  return { ...schema, properties: closed, additionalProperties: false };
}

/** A tool definition whose schema is closed. A copy; the definition it came from is not touched. */
export const closeTool = (tool: ToolDefinition): ToolDefinition => ({ ...tool, inputSchema: closeSchema(tool.inputSchema) });

const named = (names: string[]): string => names.map((n) => `\`${n}\``).join(', ');

/**
 * Refuse a call whose arguments carry a property `tool`'s schema does not declare: INVALID_REQUEST, naming the
 * undeclared ones and the declared ones. Called before the handler, so nothing has been sent.
 */
export function refuseUndeclared(tool: ToolDefinition, args: unknown): void {
  if (!isObject(args)) return;
  const declared = declaredProperties(tool.inputSchema) ?? {};
  const undeclared: string[] = [];
  const inner: string[] = [];
  /** The parts of `value`, which stands at `at`; `whole` is how the refusal calls the place, once for all items of a list. */
  const look = (schema: unknown, value: unknown, at: string, whole: string): void => {
    if (listsItsOwn(schema) && Array.isArray(value)) {
      value.forEach((item, i) => look((schema as Schema).items, item, `${at}[${i}]`, `an item of ${whole}`));
    } else if (declaresItsOwn(schema) && isObject(value)) {
      const props = declaredProperties(schema)!;
      const extra = Object.keys(value).filter((k) => !has(props, k));
      undeclared.push(...extra.map((k) => `${at}.${k}`));
      const takes = `${whole} takes ${Object.keys(props).join(', ') || 'nothing'}`;
      if (extra.length > 0 && !inner.includes(takes)) inner.push(takes);
      for (const [k, v] of Object.entries(value)) if (has(props, k)) look(props[k], v, `${at}.${k}`, `\`${at}.${k}\``);
    }
  };
  for (const [key, value] of Object.entries(args)) {
    if (has(declared, key)) look(declared[key], value, key, `\`${key}\``);
    else undeclared.push(key);
  }
  if (undeclared.length === 0) return;

  const parts: string[] = [];
  if (undeclared.includes('instance')) {
    const label = currentInstanceOrNull()?.label;
    parts.push(`No tool takes \`instance\`: this call would go to the current instance${label ? `, "${label}"` : ''}. `
      + 'To use another instance, switch with snow_core_instance_switch first.');
  }
  const others = undeclared.filter((k) => k !== 'instance');
  if (others.length > 0) {
    const names = Object.keys(declared);
    parts.push(`${tool.name} takes no ${named(others)}; it takes ${names.length > 0 ? names.join(', ') : 'no arguments'}`
      + `${inner.length > 0 ? `, and ${inner.join('; ')}` : ''}.`);
  }
  throw new ServiceNowError(`${parts.join(' ')} Nothing was sent.`, 'INVALID_REQUEST',
    { tool: tool.name, undeclared, declared: Object.keys(declared) });
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
/** Left to the tool, whose refusal says why 'true' is none of the two words, and which takes `false` for 'false' (src/tools/core.ts). */
const TOLD_BY_THE_TOOL = 'display_value';
/** A value of a playbook that is not known before its step runs. */
const isTemplate = (value: unknown): boolean => typeof value === 'string' && value.includes('{{');

/** The value as the declared type, or undefined where it does not fit. A schema without a type takes anything. */
function asDeclared(type: unknown, value: unknown): unknown {
  switch (type) {
    case 'boolean': return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : undefined;
    case 'number': case 'integer': {
      const n = typeof value === 'string' && NUMBER.test(value.trim()) ? Number(value) : value;
      return typeof n === 'number' && Number.isFinite(n) && (type === 'number' || Number.isInteger(n)) ? n : undefined;
    }
    case 'string': return typeof value === 'number' ? String(value) : typeof value === 'string' ? value : undefined;
    case 'array': return Array.isArray(value) ? value : undefined;
    case 'object': return isObject(value) ? value : undefined;
    default: return value;
  }
}

const TAKES: Record<string, string> = {
  boolean: 'true or false', number: 'a number', integer: 'a whole number', string: 'text', array: 'a list', object: 'an object',
};
/** What came instead, short: a long text is not repeated. */
const got = (value: unknown): string => {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${Array.isArray(value) ? 'a list' : `${text.slice(0, 57)}…`}` : text;
};

/**
 * The arguments with every value as the type that `tool` declares for it: a copy, `args` stays as it is. INVALID_REQUEST
 * names each value that does not fit, with what the argument takes; nothing has been sent. `null` is "not given" to a
 * tool that reads. A tool that writes refuses it: there it could mean "leave it" as well as "empty it". The columns in
 * an open object (`fields`) and the parts of an object in a list are the tool's own affair. With `later` a text that
 * holds `{{...}}` is left for the check of its step.
 */
export function typedArguments(tool: ToolDefinition, args: Record<string, unknown>, later = false): Record<string, unknown> {
  const wrong: string[] = [];
  const fit = (schema: unknown, value: unknown, at: string, parts = true): unknown => {
    if (!isObject(schema) || (later && isTemplate(value))) return value;
    const fitted = asDeclared(schema.type, value);
    if (fitted === undefined) {
      wrong.push(`\`${at}\` takes ${TAKES[schema.type as string]}, and not ${got(value)}`);
    } else if (Array.isArray(fitted)) {
      return fitted.map((item, i) => fit(schema.items, item, `${at}[${i}]`, false));
    } else if (parts && isObject(fitted) && declaresItsOwn(schema)) {
      return each(schema, fitted, `${at}.`);
    }
    return fitted;
  };
  const each = (schema: unknown, values: Record<string, unknown>, before = ''): Record<string, unknown> => {
    const declared = declaredProperties(schema) ?? {};
    return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => {
      if (value === undefined || !has(declared, key) || key === TOLD_BY_THE_TOOL) return [[key, value]];
      if (value !== null) return [[key, fit(declared[key], value, `${before}${key}`)]];
      if (tool.mutates || tool.sessionMutates) {
        wrong.push(`\`${before}${key}\` is null: leave it out, or give the value; a column is emptied with ""`);
      }
      return [];
    }));
  };
  const typed = each(tool.inputSchema, isObject(args) ? args : {});
  if (wrong.length === 0) return typed;
  throw new ServiceNowError(`${tool.name}: ${wrong.join('; ')}. Nothing was sent.`, 'INVALID_REQUEST', { tool: tool.name });
}
