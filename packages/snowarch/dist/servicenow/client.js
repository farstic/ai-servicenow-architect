// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { ownColumnsIn } from './own-columns.js';
import { ServiceNowError, markMayBeDone } from '../utils/errors.js';
import { logger } from '../utils/logging.js';
import { columnName, inQuery } from '../utils/query-value.js';
import { describePage, listAnswer, withoutOwn } from '../utils/list-page.js';
import { snFetch } from './http.js';
import { CLASSIFIED, classifyNetworkError, fillRemedy, isAbort, neverLeft } from './net-errors.js';
import { namesIn, nearest, refusal } from './filter-names.js';
import { textOf } from '../utils/record-values.js';
import { schemaCache } from '../tools/schema-cache.js';
/** The host, for a message; the raw value when it cannot be parsed — this never throws. */
const hostOfUrl = (url) => { try {
    return new URL(url).host;
}
catch {
    return url;
} };
import { currentInstanceOrNull } from './context.js';
/**
 * Errors the retry loop rethrows at once: the instance answered, and asking again gets the same
 * answer. `INSUFFICIENT_PRIVILEGES` (a 403) is an access decision, not a fault (ARC-09-C99).
 */
const NOT_RETRIED = ['AUTHENTICATION_FAILED', 'INVALID_REQUEST', 'NOT_FOUND', 'INSUFFICIENT_PRIVILEGES',
    'INSTANCE_REFUSED', 'INSTANCE_SENT_WEB_PAGE'];
/**
 * ARC-09-C322 — a page for a browser in place of an answer: what an instance sends while it is asleep
 * (`markdown/intelligent-experiences/troubleshoot-arc.md`, "returned a web page instead of a response"). It used to reach the
 * caller as if it were the data.
 */
const isWebPage = (contentType, body) => /text\/html/i.test(contentType ?? '') || /<html[\s>]/i.test(body.slice(0, 2_000));
/** ARC-09-C332 — after a request that changes something and got no answer that says how it ended. */
const LOOK_FIRST = ' Read the record before you send this again: it may have been done.';
/** The error for such a page. */
function webPageError(status, instanceUrl, look = '') {
    return new ServiceNowError(`The instance answered with a web page and not with data (HTTP ${status}) — `
        + `${fillRemedy('INSTANCE_SENT_WEB_PAGE', { host: hostOfUrl(instanceUrl) })}.${look}`, 'INSTANCE_SENT_WEB_PAGE');
}
/**
 * ARC-09-C182 — what refused a 403, read from its text (the message and the detail). The ACL wording is an access
 * decision and decides first; a data policy or a business rule is the instance's own rule, whose remedy is the record,
 * not the roles. Anything else stays the access decision it was.
 */
const ACL_REFUSAL = /acl exception|security constraints|insufficient rights/;
const RULE_REFUSAL = /data policy exception|aborted by business rule|was aborted by|the following fields are mandatory/;
function refusalCode(text) {
    const t = text.toLowerCase();
    if (ACL_REFUSAL.test(t))
        return 'INSUFFICIENT_PRIVILEGES';
    return RULE_REFUSAL.test(t) ? 'INSTANCE_REFUSED' : 'INSUFFICIENT_PRIVILEGES';
}
/** The code of an answer that is not 2xx: of a request, and of one item of a batch (ARC-09-C342). `text` is what the answer says. */
export function codeOfStatus(status, text) {
    if (status === 401)
        return 'AUTHENTICATION_FAILED';
    if (status === 403)
        return refusalCode(text);
    if (status === 404)
        return 'NOT_FOUND';
    if (status === 400)
        return 'INVALID_REQUEST';
    return status === 429 || status === 503 ? 'RATE_LIMITED' : 'REQUEST_FAILED';
}
/** How much of a refusal's non-JSON body the message shows (ARC-09-C176): enough to name a gateway, not a page. */
const NON_JSON_BODY_SHOWN = 200;
/** A response body as a message shows it (ARC-09-C179): the parsed JSON re-serialised, or the raw text, collapsed and cut. */
function shownBody(body) {
    if (body === undefined)
        return '(empty)';
    const text = (typeof body === 'string' ? body : JSON.stringify(body)).replace(/\s+/g, ' ').trim();
    return text === '' ? '(empty)' : text.slice(0, NON_JSON_BODY_SHOWN);
}
// ─── The Batch API's bodies (ARC-09-C108) ────────────────────────────────────────────────────
//
// vendor/ServiceNowDocs/markdown/api-reference/rest-apis/batch-api.md: `rest_requests.body` is the
// "Base64-encoded body of the request ... Before encoding, the body can be in any format", and
// `serviced_requests.body` is the "Base64 encoded body of the response. To get the value of the body,
// Base64 decode the content of this parameter."
/** A request body as the page wants it: the Base64 of its text. A string is a body in a format of the caller's choosing. */
function encodeBatchBody(body) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Buffer.from(text, 'utf8').toString('base64');
}
/**
 * A response body as the caller can use it: decoded, then parsed when it is JSON. Base64 that is not JSON
 * (the page's own example answers in XML) comes back as the decoded text. A string that is NOT Base64 - or
 * whose bytes are not UTF-8, which is what a short plain word like "test" decodes to - is kept as it came:
 * guessing would turn a plain body into garbage. A body that is already JSON text is parsed.
 */
function decodeBatchBody(body) {
    if (typeof body !== 'string' || body === '')
        return body;
    const compact = body.replace(/\s+/g, '');
    let text = body;
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.length % 4 === 0) {
        const decoded = Buffer.from(compact, 'base64').toString('utf8');
        // The round trip is the whole test: bytes that are not UTF-8 decode to replacement characters, which
        // do not encode back to the same string, and a string that is not canonical Base64 does not either.
        // (A check for U+FFFD in the text would add nothing and would refuse a body that really contains one.)
        if (Buffer.from(decoded, 'utf8').toString('base64') === compact)
            text = decoded;
    }
    try {
        return JSON.parse(text);
    }
    catch {
        return text;
    }
}
/**
 * ARC-09-C342: the bytes of a file that is handed over as base64, or a refusal before anything is sent. `Buffer.from`
 * decodes whatever it is given: the head of a data URL became bytes of the file, and a plain text became a damaged one.
 * White space is taken out (a wrapped text); the round trip is the test of the rest, as in `decodeBatchBody`.
 */
function fileBytes(content) {
    const refuse = (why) => { throw new ServiceNowError(`content_base64 ${why} Nothing was sent.`, 'INVALID_REQUEST'); };
    if (typeof content !== 'string')
        return refuse('is not a text.');
    const text = content.trim();
    const head = /^data:/i.test(text) ? text.slice(0, text.indexOf(',') + 1) : '';
    if (head !== '' && !/;base64,$/i.test(head))
        refuse('is a data URL without ;base64 in its head.');
    const base64 = text.slice(head.length).replace(/\s+/g, '');
    if (base64 === '')
        refuse('is empty.');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.toString('base64') !== base64) {
        refuse('is not base64. It takes the bytes of the file in standard base64, filled up with =, and not a text or a path.');
    }
    return bytes;
}
// ─── Input validation helpers ────────────────────────────────────────────────
/** Validate and sanitize ServiceNow table names (alphanumeric + underscores only) */
function validateTableName(table) {
    if (!table || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(table)) {
        throw new ServiceNowError(`Invalid table name: "${table}". Must contain only letters, numbers, and underscores.`, 'VALIDATION_ERROR');
    }
    return table;
}
/** Validate ServiceNow sys_id format (32-char hex string) */
function validateSysId(sysId) {
    if (!sysId || !/^[0-9a-f]{32}$/i.test(sysId)) {
        throw new ServiceNowError(`Invalid sys_id: "${sysId}". Must be a 32-character hex string.`, 'VALIDATION_ERROR');
    }
    return sysId;
}
/**
 * Allowlist of safe GlideSystem functions permitted in javascript: query expressions. ARC-09-C172 added the Start, End
 * and Local forms of the …Ago functions: the GlideSystem API documents them, and the platform's own filter operators
 * write them into encoded queries (`markdown/platform-user-interface/r_OpAvailableFiltersQueries.md`).
 */
const SAFE_GS_PATTERN = /^javascript:gs\.(getUserID|beginningOfToday|endOfToday|beginningOfYesterday|endOfYesterday|beginningOfLastMonth|endOfLastMonth|beginningOfThisMonth|endOfThisMonth|beginningOfThisQuarter|endOfThisQuarter|beginningOfThisYear|endOfThisYear|beginningOfNextMonth|endOfNextMonth|beginningOfLast7Days|endOfLast7Days|beginningOfLastYear|endOfLastYear|daysAgo|daysAgoStart|daysAgoEnd|daysAgoLocal|hoursAgo|hoursAgoStart|hoursAgoEnd|minutesAgo|minutesAgoStart|minutesAgoEnd|monthsAgo|monthsAgoStart|monthsAgoEnd|quartersAgo|quartersAgoStart|quartersAgoEnd|yearsAgo|now|dateGenerate)\([\d,\s'":-]*\)$/i;
/** What the Aggregate API computes (`markdown/api-reference/rest-apis/c_AggregateAPI.md`), and what its field is to it, for the sentence that asks for one. */
const AGGREGATE_FIELD = {
    SUM: 'the numeric field to add up',
    AVG: 'the numeric field to average',
    MIN: 'the field whose lowest value you want',
    MAX: 'the field whose highest value you want',
};
/**
 * The function a tool's caller asked for, COUNT when none was, refused here when the instance could not be asked for it: before any call (ARC-09-C186).
 * `argument` is the tool's own name for the field.
 */
export function aggregateAsked(asked, field, argument) {
    const name = String(asked || 'COUNT').toUpperCase();
    if (name === 'COUNT')
        return name;
    if (!Object.hasOwn(AGGREGATE_FIELD, name)) {
        throw new ServiceNowError(`Unknown aggregate "${asked}": use COUNT, SUM, AVG, MIN or MAX.`, 'INVALID_REQUEST');
    }
    const aggregate = name;
    if (!field) {
        throw new ServiceNowError(`${argument} is required for ${aggregate}: name ${AGGREGATE_FIELD[aggregate]}. COUNT needs no field.`, 'INVALID_REQUEST');
    }
    return aggregate;
}
/** Whether an answer of the Aggregate API holds no figure other than 0, at any depth: no group, or an empty sum (ARC-09-C344). */
const noFigure = (result) => (result !== null && typeof result === 'object' ? Object.values(result).every(noFigure) : !Number(result));
/**
 * A query for a count, without the terms that sort and group a list (`markdown/api-reference/rest-api-explorer/c_RESTAPI.md`). The
 * Aggregate API has parameters of its own for both, and no page says what such a term does to a count (ARC-09-C186). A double
 * caret stands for a caret in a value and separates nothing.
 */
const withoutOrder = (query = '') => (query.match(/(?:\^\^|[^^])+/g) ?? []).filter((term) => !/^(?:ORDERBY|GROUPBY)/.test(term)).join('^');
/**
 * A tool's own conditions in every part of a caller's query. `^NQ` begins a new query, so a condition at one end holds for the first part, or for the
 * last, only; `^^` is a caret in a value. In front, they stand before `^EQ` and before the sort (ARC-09-C349). `^OR` belongs to the condition before
 * it: a part that begins with it would make the last of them one of two alternatives, so it is refused. `ORDERBY` begins with the same two letters
 * and is a sort. Without a condition of its own the query goes out as it is (ARC-09-C352).
 */
export function inEveryPart(query, own) {
    const conditions = [own].flat().filter(Boolean).join('^');
    if (!conditions)
        return query || undefined;
    const parts = [''];
    for (const piece of (query ?? '').replace(/^\^(?!\^)/, '').split(/(\^\^|\^NQ)/)) {
        if (piece === '^NQ')
            parts.push('');
        else
            parts[parts.length - 1] += piece;
    }
    const or = parts.find((part) => /^OR(?!DERBY)/.test(part));
    if (or) {
        throw new ServiceNowError(`"${or.slice(0, 80)}" begins with OR, which belongs to the condition before it, and there is none: what this tool filters by `
            + 'itself holds for every part of a query. For a filter without it use snow_core_records_query.', 'INVALID_REQUEST');
    }
    return parts.map((part) => (part ? `${conditions}^${part}` : conditions)).join('^NQ');
}
/** The query without these conditions, in each of its parts (ARC-09-C349); nothing when none is left. `^^` is a caret in a value and separates nothing. */
export function withoutConditions(query, conditions) {
    const parts = [[]];
    for (const term of query?.match(/(?:\^\^|[^^])+/g) ?? []) {
        const next = term.startsWith('NQ');
        if (next)
            parts.push([]);
        const condition = next ? term.slice(2) : term;
        if (!conditions.includes(condition))
            parts.at(-1).push(condition);
    }
    return parts.map((part) => part.join('^')).join('^NQ') || undefined;
}
/** Validate and sanitize ServiceNow encoded query strings */
export function validateQuery(query) {
    if (!query)
        return query;
    // Validate javascript: expressions against safe GlideSystem function allowlist
    const jsMatches = query.match(/javascript:[^@^]*/gi);
    if (jsMatches) {
        for (const match of jsMatches) {
            if (!SAFE_GS_PATTERN.test(match.trim())) {
                throw new ServiceNowError(`Query contains unsafe JavaScript expression: "${match.substring(0, 60)}…". Only standard GlideSystem date/user `
                    + 'functions are allowed; for anything else, compute the value and send it literally, '
                    + 'e.g. sys_created_on>2026-10-17 06:00:00.', 'VALIDATION_ERROR');
            }
        }
    }
    // Enforce max query length
    if (query.length > 4096) {
        throw new ServiceNowError('Query string exceeds maximum length of 4096 characters.', 'VALIDATION_ERROR');
    }
    return query;
}
/**
 * ARC-09-C125 — a query's page size: the instance's `maxRecords`, this when the store sets none, and never more
 * than `MAX_PAGE`. Exported because `snow_core_records_query`'s description states both, from here, so the
 * advertised default cannot drift from the one sent again (it said "default: 10" while this sent 100).
 */
export const DEFAULT_MAX_RECORDS = 100;
export const MAX_PAGE = 1000;
/** ARC-09-C344 — the check of a caller's filter: how many new names in one call, and how long each count is waited for. */
const NAMES_A_CALL = 6;
const CHECK_LIMIT_MS = 5_000;
/** A column that no table has, and the refusals after which the same count is not asked for again. */
const NO_COLUMN = 'snowarch_no_such_column';
const BARS = ['INSUFFICIENT_PRIVILEGES', 'AUTHENTICATION_FAILED'];
/**
 * Whether a count of the records that are empty and not empty in one field is that of the whole table, which it is when the instance left the
 * name out. A few such records prove nothing: a page has one line for "is empty" and one for "is empty string" and does not say how they
 * differ (`markdown/platform-user-interface/r_OpAvailableFiltersQueries.md`), so a record may be both. Nine tenths of the table, because
 * records come and go between the two counts (ARC-09-C344).
 */
const isWhole = (both, all) => both >= all * 0.9;
/** The dictionary's column of that name, as `snow_disco_table_discover` read it; one through a reference when the columns of its table were read too. */
function columnOf(table, name) {
    const [first, ...rest] = name.split('.');
    const schema = schemaCache.get(currentInstanceOrNull()?.label ?? '', table);
    const column = schema?.columns.find(({ element }) => element === first);
    return !column || rest.length === 0 ? column : columnOf(textOf(column.reference), rest.join('.'));
}
/** The columns that hold a journal, for a table whose dictionary was not read. */
const JOURNALS = ['work_notes', 'comments', 'comments_and_work_notes'];
/**
 * What is said of a journal in a filter; undefined for any other column. Its entries are records of another table
 * (`markdown/api-reference/web-services/retrieving-journal-entries.md`), so the column is shown empty, and no page says what an instance does
 * with a condition on it: it is neither counted nor refused (ARC-09-C344).
 */
function journalNote(table, name) {
    const last = name.split('.').at(-1);
    const type = textOf(columnOf(table, name)?.internal_type);
    if (type ? !type.startsWith('journal') : !JOURNALS.includes(last))
        return undefined;
    // A journal_list shows the entries of other fields (`markdown/platform-administration/c_JournalFields.md`).
    const element = last === 'comments_and_work_notes' ? 'elementINcomments,work_notes^' : type === 'journal_list' ? '' : `element=${last}^`;
    return `${name} (${type ? 'a journal: its' : 'if this column is a journal, its'} entries are records of sys_journal_field, to be searched there with ${element}valueLIKE...)`;
}
export class ServiceNowClient {
    baseUrl;
    authMethod;
    authMode;
    oauthConfig;
    basicConfig;
    maxRetries;
    retryDelayMs;
    requestTimeoutMs;
    limitBody;
    /** For impersonation mode: user sys_id to pass in X-Sn-Impersonate */
    impersonateUserSysId;
    /** For per-user mode: pre-loaded token overrides service-account auth */
    perUserBearerToken;
    accessToken;
    tokenExpiry;
    /** ARC-09-C344 — `table name`: the instance has the name, or this account may not ask. Lasts as long as the session with the instance. */
    filterNames = new Map();
    /** ARC-09-C344 — what `leavesOut` found, or is about to find. */
    unreadLeftOut;
    constructor(config) {
        this.baseUrl = config.instanceUrl.replace(/\/$/, ''); // Remove trailing slash
        this.authMethod = config.authMethod;
        this.authMode = config.authMode || 'service-account';
        this.oauthConfig = config.oauth;
        this.basicConfig = config.basic;
        // `??`, not `||`. With `||`, a configured **0** is falsy and silently becomes the default,
        // so `MAX_RETRIES=0` gave three retries and `RETRY_DELAY_MS=0` gave a one-second backoff —
        // "no retries" and "no delay" were unexpressible, and nothing said so. Found while an
        // audit test that set both to 0 took seven seconds a call (1 s + 2 s + 4 s of backoff).
        this.maxRetries = config.maxRetries ?? 3;
        this.retryDelayMs = config.retryDelayMs ?? 1000;
        this.requestTimeoutMs = config.requestTimeoutMs ?? 30000;
        this.limitBody = config.limitBody ?? false;
        this.impersonateUserSysId = config.impersonateUserSysId;
        this.perUserBearerToken = config.perUserBearerToken;
    }
    /**
     * Return a copy of this client configured to run as a specific user.
     * Used for per-request user context switching without mutating the shared client.
     */
    withUser(options) {
        const copy = Object.create(Object.getPrototypeOf(this));
        Object.assign(copy, this);
        if (options.sysId) {
            copy.authMode = 'impersonation';
            copy.impersonateUserSysId = options.sysId;
        }
        if (options.bearerToken) {
            copy.authMode = 'per-user';
            copy.perUserBearerToken = options.bearerToken;
        }
        return copy;
    }
    /**
     * Authenticate with ServiceNow using OAuth or Basic Auth
     */
    async authenticate() {
        if (this.authMethod === 'basic') {
            // Basic auth doesn't require token acquisition
            return;
        }
        // Check if we have a valid token
        if (this.accessToken && this.tokenExpiry && Date.now() < this.tokenExpiry) {
            return; // Token still valid
        }
        // Acquire OAuth token
        if (!this.oauthConfig?.clientId || !this.oauthConfig?.clientSecret) {
            throw new ServiceNowError('OAuth client ID and secret are required for OAuth authentication', 'AUTHENTICATION_FAILED');
        }
        if (!this.oauthConfig?.username || !this.oauthConfig?.password) {
            throw new ServiceNowError('Username and password are required for OAuth password grant', 'AUTHENTICATION_FAILED');
        }
        const tokenUrl = `${this.baseUrl}/oauth_token.do`;
        const body = new URLSearchParams({
            grant_type: 'password',
            client_id: this.oauthConfig.clientId,
            client_secret: this.oauthConfig.clientSecret,
            username: this.oauthConfig.username,
            password: this.oauthConfig.password,
        });
        // ARC-09-C322 — the limit that every other request has. This one had none of ours, so an instance that did not answer held the first call for as long
        // as the HTTP library waits (minutes), and then read as a refused sign-in.
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
        try {
            const response = await snFetch(tokenUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: body.toString(),
                signal: controller.signal,
            });
            if (!response.ok) {
                // ARC-09-C322 — three statuses refuse the sign-in. Any other one says nothing about the credentials, and read as a refusal it ended an
                // installation in a failure and sent the user to change a password that works.
                const code = [400, 401, 403].includes(response.status) ? 'AUTHENTICATION_FAILED'
                    : [429, 503].includes(response.status) ? 'RATE_LIMITED' : 'REQUEST_FAILED';
                throw new ServiceNowError(`OAuth authentication failed: ${response.status} ${response.statusText}`, code, { status: response.status });
            }
            const answer = await response.text();
            let tokenData;
            try {
                tokenData = JSON.parse(answer);
            }
            catch {
                if (isWebPage(response.headers?.get?.('content-type'), answer))
                    throw webPageError(response.status, this.baseUrl);
                throw new ServiceNowError(`OAuth authentication failed: the answer to the sign-in was no JSON (HTTP ${response.status})`, 'REQUEST_FAILED', { status: response.status });
            }
            if (!tokenData?.access_token)
                throw new ServiceNowError('OAuth authentication failed: the answer holds no access token', 'AUTHENTICATION_FAILED');
            this.accessToken = tokenData.access_token;
            // Set expiry to 90% of actual expiry time for safety margin
            this.tokenExpiry = Date.now() + (tokenData.expires_in * 1000 * 0.9);
            logger.debug('OAuth token acquired successfully');
        }
        catch (error) {
            if (error instanceof ServiceNowError) {
                throw error;
            }
            // ARC-09-C322 — a request that got no answer says nothing about the credentials either, so it keeps the network's code.
            const diagnosis = classifyNetworkError(error, process.env, { host: hostOfUrl(this.baseUrl) });
            throw new ServiceNowError(`OAuth authentication error: ${error instanceof Error ? error.message : 'Unknown error'} — ${diagnosis.remedy}`, diagnosis.code);
        }
        finally {
            clearTimeout(timeout);
            controller.abort(); // the body of a refused answer is not read, and a request that stays open keeps the process alive
        }
    }
    /**
     * Get authorization header for requests.
     * Per-user mode returns the user's own Bearer token directly.
     * Impersonation and service-account modes use the configured service account.
     */
    getAuthHeader() {
        // Per-user: use the individual user's token (highest precedence)
        if (this.authMode === 'per-user' && this.perUserBearerToken) {
            return `Bearer ${this.perUserBearerToken}`;
        }
        if (this.authMethod === 'basic') {
            if (!this.basicConfig?.username || !this.basicConfig?.password) {
                throw new ServiceNowError('Username and password are required for Basic authentication', 'AUTHENTICATION_FAILED');
            }
            const credentials = Buffer.from(`${this.basicConfig.username}:${this.basicConfig.password}`).toString('base64');
            return `Basic ${credentials}`;
        }
        else {
            if (!this.accessToken) {
                throw new ServiceNowError('OAuth token not available. Call authenticate() first.', 'AUTHENTICATION_FAILED');
            }
            return `Bearer ${this.accessToken}`;
        }
    }
    /**
     * Returns the X-Sn-Impersonate header value if impersonation mode is active.
     * ServiceNow executes the request in the context of the named user's roles/ACLs.
     */
    getImpersonateHeader() {
        if (this.authMode === 'impersonation' && this.impersonateUserSysId) {
            return this.impersonateUserSysId;
        }
        return undefined;
    }
    /**
     * Make HTTP request with retry logic
     *
     * `requestedRetries` can only LOWER the client's own policy (`this.maxRetries`). It is reachable
     * from a tool argument (`QueryRecordsParams.retries`), so a value that raised it, or that was not
     * a count at all (`NaN`, `Infinity`, a string), would let a caller pick how many times this
     * client hammers an instance. Anything that is not a non-negative integer is ignored.
     *
     * ARC-09-C332 — a request that changes something is sent again only when it surely was not carried out. Until then a create that timed out was sent up to
     * three times more, and an instance that was only slow made a record of each. A caller that sets `requestedRetries` for a change (the start of a CI/CD
     * run) says in its own words where to look.
     */
    async request(url, options = {}, requestedRetries, onResponse, limitMs = this.requestTimeoutMs, changes = (options.method ?? 'GET').toUpperCase() !== 'GET') {
        let lastError;
        const maxRetries = requestedRetries !== undefined && Number.isInteger(requestedRetries) && requestedRetries >= 0
            ? Math.min(requestedRetries, this.maxRetries)
            : this.maxRetries;
        const look = changes && requestedRetries === undefined ? LOOK_FIRST : '';
        let mayBeDone = false;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            let retryAfterMs; // set from a 429/503 Retry-After header
            let status = 0; // of the answer; 0 as long as there is none
            try {
                const extraHeaders = {};
                const impersonateHeader = this.getImpersonateHeader();
                if (impersonateHeader) {
                    extraHeaders['X-Sn-Impersonate'] = impersonateHeader;
                }
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), limitMs);
                let response;
                let body = '';
                try {
                    response = await snFetch(url, {
                        ...options,
                        signal: controller.signal,
                        headers: {
                            'Accept': 'application/json',
                            'Content-Type': 'application/json',
                            'Authorization': this.getAuthHeader(),
                            ...extraHeaders,
                            ...options.headers,
                        },
                    });
                    status = response.status;
                    if (!this.limitBody)
                        clearTimeout(timeout); // ARC-09-C322: from here on an ordinary answer may take its time (see `limitBody`)
                    if (status !== 204)
                        body = await response.text();
                }
                finally {
                    clearTimeout(timeout);
                }
                // Handle HTTP errors
                if (!response.ok) {
                    let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
                    let errorDetail;
                    try {
                        const errorJson = JSON.parse(body);
                        if (errorJson.error?.message) {
                            errorMessage = errorJson.error.message;
                        }
                        // ServiceNow nests the specific cause (e.g. the referencing table/field) in `detail`
                        if (errorJson.error?.detail) {
                            errorDetail = String(errorJson.error.detail);
                        }
                    }
                    catch {
                        // Not JSON (a gateway's page, say): its own text, shortened, after the status line.
                        const text = body.replace(/\s+/g, ' ').trim();
                        if (text)
                            errorMessage = `${errorMessage}: ${text.slice(0, NON_JSON_BODY_SHOWN)}`;
                    }
                    // ARC-09-C347 — whether a product is installed is not what the instance says here.
                    if (/^Invalid table \S+$/.test(errorMessage))
                        errorMessage = `${errorMessage}: the instance does not have this table, or this account may not read it`;
                    // ARC-09-C176 — the detail is where a refusal says what refused it (an ACL, a Business Rule, a
                    // scope), so it is part of the message the caller reads, not only of `details`.
                    if (errorDetail && !errorMessage.includes(errorDetail))
                        errorMessage = `${errorMessage}: ${errorDetail}`;
                    // Map HTTP status to error codes. The default was `API_ERROR`, which is in no
                    // registry and so reached a caller with no meaning and no remedy attached —
                    // invisible until `ServiceNowError` took the registry's union as its code type.
                    // `REQUEST_FAILED` is the registered code for exactly this case: the instance
                    // refused and its response is the only information there is.
                    const errorCode = codeOfStatus(response.status, `${errorMessage} ${errorDetail ?? ''}`);
                    if (errorCode === 'RATE_LIMITED') {
                        // Honor Retry-After (delta-seconds or HTTP-date) for the backoff below.
                        const ra = response.headers.get('retry-after');
                        if (ra) {
                            const secs = Number(ra);
                            retryAfterMs = Number.isFinite(secs)
                                ? secs * 1000
                                : Math.max(0, new Date(ra).getTime() - Date.now());
                        }
                    }
                    throw new ServiceNowError(errorMessage, errorCode, {
                        status: response.status,
                        detail: errorDetail,
                    });
                }
                // 204 No Content or empty body (e.g. a successful DELETE) has nothing to parse.
                // Parsing it as JSON would throw, get caught below, and trigger a spurious retry
                // whose second DELETE then 404s — making a successful delete report NOT_FOUND.
                // ARC-09-C125: a caller that needs a header of a successful answer (X-Total-Count) reads it here.
                onResponse?.(response);
                if (!body)
                    return undefined;
                try {
                    return JSON.parse(body);
                }
                catch { /* a page, or a text that its caller expects */ }
                if (isWebPage(response.headers?.get?.('content-type'), body))
                    throw webPageError(response.status, this.baseUrl, look);
                return body;
            }
            catch (error) {
                lastError = error instanceof Error ? error : new Error('Unknown error');
                // Don't retry an answer: the instance understood the request and refused it. A 401 is
                // not made valid by asking again (and risks a lockout), a 400 or 404 does not change, and
                // a 403 is an access decision (ARC-09-C99) - the same role is checked the same way each
                // time, so a retry costs 1s + 2s + 4s of backoff to be told no four times. What is retried
                // is what can clear: a rate limit, a server error, a request that never arrived.
                if (error instanceof ServiceNowError) {
                    if (NOT_RETRIED.includes(error.code)) {
                        // A page in place of an answer does not say how a change ended.
                        throw changes && error.code === 'INSTANCE_SENT_WEB_PAGE' ? markMayBeDone(error) : error;
                    }
                }
                // ARC-09-C332 — a change is put off (429, 503) or never left, and is sent again; or it is refused (405, 409), and the answer would be the same; or
                // nobody here knows how it ended.
                if (changes) {
                    const notDone = status === 0 ? neverLeft(error) : status === 429 || status === 503;
                    mayBeDone = !notDone && !(status >= 400 && status < 500);
                    if (!notDone)
                        break;
                }
                // Retry on network errors, rate limits, or server errors
                if (attempt < maxRetries) {
                    const backoff = this.retryDelayMs * Math.pow(2, attempt); // Exponential backoff
                    // A 429/503 Retry-After takes precedence over backoff (capped at 60s).
                    const delay = retryAfterMs !== undefined ? Math.min(retryAfterMs, 60000) : backoff;
                    logger.warn(`Request failed, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }
            }
        }
        // Surface the real cause from a fetch failure, CLASSIFIED.
        //
        // This used to throw the raw system code — `ENOTFOUND`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`,
        // `ECONNREFUSED` — with the message `Failed to query records: <cause.message>`. Every one of
        // those is accurate and none of them tells a user on a corporate laptop what to do, which is
        // R-3: the three most common failures there have three different remedies, and the one people
        // reach for first (their credentials) is the one that is fine.
        if (lastError) {
            const cause = lastError.cause;
            const after = mayBeDone && look ? `.${look}` : '';
            // ARC-09-C322 — an abort is this client's own limit and carries no cause: the instance took the connection and did not answer. It ended as an
            // error without a name.
            if (cause || isAbort(lastError)) {
                // The host is passed, so the server-facing message names the instance the request was
                // for rather than the registry's `<host>` placeholder.
                const diagnosis = classifyNetworkError(lastError, process.env, { host: hostOfUrl(this.baseUrl) });
                throw markMayBeDone(new ServiceNowError(`${changes ? 'The request failed' : 'Failed to query records'}: ${(cause ?? lastError).message} — ${diagnosis.remedy}${after}`, diagnosis.code), { mayBeDone });
            }
            if (after)
                lastError.message = lastError.message.replace(/\.?$/, after);
            throw markMayBeDone(lastError, { mayBeDone });
        }
        throw new Error('Request failed after retries');
    }
    /**
     * Query records from a ServiceNow table
     */
    async queryRecords(params) {
        // Validate inputs
        validateTableName(params.table);
        if (params.query)
            validateQuery(params.query);
        if (params.orderBy)
            columnName(params.orderBy);
        // Authenticate before making API calls
        await this.authenticate();
        // Build query parameters
        const queryParams = new URLSearchParams();
        if (params.query) {
            queryParams.set('sysparm_query', params.query);
        }
        if (params.fields) {
            queryParams.set('sysparm_fields', params.fields);
        }
        let limit;
        if (params.limit !== undefined && params.limit > 0) {
            limit = Math.min(params.limit, MAX_PAGE);
        }
        else {
            // Default page size from the addressed instance's maxRecords (store-declared, default
            // 100), capped at 1000. It used to come from process.env.MAX_RECORDS with a fallback
            // of 10 — process-global, and so the same for every instance the server held.
            // Outside a request (a direct client construction in a test) there is no ambient
            // instance, and 100 is the documented default.
            const rt = currentInstanceOrNull();
            limit = Math.min(rt?.maxRecords ?? (Number(process.env.MAX_RECORDS) || DEFAULT_MAX_RECORDS), MAX_PAGE);
        }
        queryParams.set('sysparm_limit', limit.toString());
        if (params.offset !== undefined) {
            queryParams.set('sysparm_offset', params.offset.toString());
        }
        if (params.orderBy) {
            // `-field` means descending, and the platform's encoded form is `ORDERBYDESC<field>` —
            // ONE term. This used to build `ORDERBY<field>^ORDERBYDESC`: two terms, the first sorting
            // ascending and the second a bare operator with no field. ServiceNow does not reject it,
            // it just sorts ascending, so every "newest first" query returned the OLDEST records and
            // looked like it had worked. That is the defect behind field-notes' sort workaround and
            // the "newest is years old" note in the legacy setup text.
            //
            // Multiple fields are comma-separated and joined per term, each carrying its own
            // direction: `-priority,sys_created_on` → `ORDERBYDESCpriority^ORDERBYsys_created_on`.
            const terms = params.orderBy.split(',')
                .map((raw) => raw.trim())
                .filter((raw) => raw.length > 0)
                .map((raw) => (raw.startsWith('-')
                ? `ORDERBYDESC${raw.slice(1)}`
                : `ORDERBY${raw}`));
            if (terms.length > 0) {
                const sort = terms.join('^');
                queryParams.set('sysparm_query', params.query ? `${params.query}^${sort}` : sort);
            }
            else if (params.query) {
                // `orderBy: ','` or `'  '` — nothing to sort by, but the query must still survive.
                queryParams.set('sysparm_query', params.query);
            }
        }
        // ARC-09-C205 — the stored value and the label of every field, passed through as the instance sends them. Only for
        // 'all', and set last, so a call without it sends today's request byte for byte.
        if (params.displayValue === 'all')
            queryParams.set('sysparm_display_value', 'all');
        const url = `${this.baseUrl}/api/now/table/${params.table}?${queryParams.toString()}`;
        logger.info(`Querying ServiceNow table: ${params.table}`);
        logger.debug(`Query: ${this.maskQuery(params.query)}`);
        try {
            // ARC-09-C125: X-Total-Count, the "Total count of records returned by the query"
            // (markdown/api-reference/rest-apis/c_TableAPI.md:463), is how a caller tells a page from the
            // whole list: `count` is the page's length. Null when the instance does not send it.
            let totalHeader = null;
            let status;
            const response = await this.request(url, {}, params.retries, (r) => { status = r.status; totalHeader = r.headers?.get?.('x-total-count') ?? null; });
            // ARC-09-C322 — nothing, or a text, is no list. It ended in a sentence of JavaScript, which a probe took for a failure of the network.
            if (typeof response !== 'object' || !response?.result) {
                throw new ServiceNowError(`Failed to query records: the instance answered without data (HTTP ${status ?? 'unknown'})`, 'REQUEST_FAILED', { status });
            }
            const total = totalHeader !== null && /^\d+$/.test(String(totalHeader).trim()) ? Number(totalHeader) : null;
            const query = queryParams.get('sysparm_query');
            const count = response.result.length;
            const { unasked, ...checked } = await this.checkFilter(params.table, params.asked === true ? query : params.asked, { nothing: count === 0 && !total, rows: response.result, more: ownColumnsIn(params.table, params.query), unasked: params.unasked });
            // Asked again without them: `read_from` holds what was sent, and an instance that answers an unknown column with nothing has shown no record.
            if (unasked)
                return withoutOwn(await this.queryRecords({ ...params, query: withoutConditions(params.query, unasked), unasked: undefined }), unasked);
            // ARC-09-C329: how many there are and where to read on, beside every list. The query is the one that was sent, the sort included.
            return {
                ...describePage({ count, total, limit, offset: params.offset ?? 0, table: params.table, query, ...checked, word_not_checked: [...params.unsure ?? []] }),
                records: response.result,
            };
        }
        catch (error) {
            if (error instanceof ServiceNowError) {
                throw error;
            }
            throw new ServiceNowError(`Failed to query records: ${error instanceof Error ? error.message : 'Unknown error'}`, 'QUERY_FAILED');
        }
    }
    /**
     * Get a single record by sys_id
     */
    /**
     * The user name this client authenticates as.
     *
     * `snow_us_capture_target_set` needs it to resolve `sys_user` and to scope
     * `snow_us_active_update_set_ensure` to the caller's own in-progress update sets. It is
     * the USER NAME, never the password, and no tool puts it in a response — a caller who can
     * see the answer can already see the instance, but a response is also a log line.
     */
    getAuthUsername() {
        return this.authMethod === 'oauth' ? this.oauthConfig?.username : this.basicConfig?.username;
    }
    /**
     * The encoded query, with this client's own account name replaced.
     *
     * `snow_us_active_update_set_ensure` builds `…^sys_created_by=<username>` (ARC-04-S07, so
     * that it returns only the caller's update sets), and at debug level that string went
     * straight to stderr. ARC-04-S10's no-secrets sweep caught it: the fixture username appeared
     * in the captured log.
     *
     * Replacing the known account name rather than pattern-matching `sys_created_by=`: the value
     * is the thing that must not be printed, and it can arrive under any field. This does not
     * make queries free of personal data in general — a caller's own `caller_id=` filter still
     * prints, which is documented — it removes the ONE value the server itself put there.
     */
    maskQuery(query) {
        if (!query)
            return 'none';
        const user = this.getAuthUsername();
        if (!user)
            return query;
        return query.split(user).join('<user>');
    }
    async getRecord(table, sysId, fields, displayValue) {
        validateTableName(table);
        validateSysId(sysId);
        await this.authenticate();
        const queryParams = new URLSearchParams();
        if (fields) {
            queryParams.set('sysparm_fields', fields);
        }
        // ARC-09-C205 — as queryRecords: only for 'all', and last.
        if (displayValue === 'all')
            queryParams.set('sysparm_display_value', 'all');
        const url = `${this.baseUrl}/api/now/table/${table}/${sysId}${queryParams.toString() ? '?' + queryParams.toString() : ''}`;
        logger.info(`Getting record from ${table}: ${sysId}`);
        try {
            const response = await this.request(url);
            return response.result;
        }
        catch (error) {
            if (error instanceof ServiceNowError) {
                throw error;
            }
            throw new ServiceNowError(`Failed to get record: ${error instanceof Error ? error.message : 'Unknown error'}`, 'QUERY_FAILED');
        }
    }
    /**
     * Search CMDB configuration items
     */
    async searchCmdbCi(query, limit = 10) {
        logger.info('Searching CMDB CIs');
        return this.queryRecords({ table: 'cmdb_ci', query, asked: query, limit: Math.min(limit, 100) });
    }
    /**
     * Get a specific CMDB configuration item
     */
    async getCmdbCi(ciSysId, fields) {
        return this.getRecord('cmdb_ci', ciSysId, fields);
    }
    // ARC-09-C329: these four lists were asked for without a limit, so the instance sent up to 10,000 rows
    // (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_limit) and nothing said that there were more. A page of theirs is as
    // large as a page can be, and names the next one.
    /**
     * List relationships for a CI
     */
    async listRelationships(ciSysId) {
        logger.info(`Listing relationships for CI: ${ciSysId}`);
        return listAnswer(await this.queryRecords({ table: 'cmdb_rel_ci', query: `parent=${inQuery(ciSysId)}^ORchild=${inQuery(ciSysId)}`, limit: MAX_PAGE }), 'relationships');
    }
    /**
     * List discovery schedules
     */
    async listDiscoverySchedules(activeOnly = false) {
        logger.info('Listing discovery schedules');
        return listAnswer(await this.queryRecords({ table: 'discovery_schedule', query: activeOnly ? 'active=true' : undefined, limit: MAX_PAGE }), 'schedules');
    }
    /**
     * List MID servers
     */
    async listMidServers(activeOnly = false) {
        logger.info('Listing MID servers');
        return listAnswer(await this.queryRecords({ table: 'ecc_agent', query: activeOnly ? 'status=Up' : undefined, limit: MAX_PAGE }), 'mid_servers');
    }
    /**
     * List active events
     */
    async listActiveEvents(query, limit = 10) {
        logger.info('Listing active events');
        return this.queryRecords({ table: 'em_event', query, asked: query, orderBy: '-time_of_event', limit });
    }
    /**
     * Get CMDB health dashboard metrics: counts of the instance, never of the rows of a page (ARC-09-C329).
     */
    async cmdbHealthDashboard() {
        logger.info('Getting CMDB health metrics');
        // One after the other, so that a refused sign-in is met once; the counts by field follow together.
        const servers = await this.countRecords('cmdb_ci_server');
        const adapters = await this.countRecords('cmdb_ci_network_adapter');
        const having = async (field, table, all) => (all === 0 ? 0 : this.countRecords(table, `${field}ISNOTEMPTY`));
        const [ip, os, serial, adapterIp, mac] = await Promise.all([
            ...['ip_address', 'os', 'serial_number'].map((field) => having(field, 'cmdb_ci_server', servers)),
            ...['ip_address', 'mac_address'].map((field) => having(field, 'cmdb_ci_network_adapter', adapters)),
        ]);
        const share = (part, all) => (all > 0 ? ((part / all) * 100).toFixed(2) : '0');
        return {
            server_metrics: {
                total: servers, with_ip: ip, with_os: os, with_serial: serial,
                ip_completeness: share(ip, servers), os_completeness: share(os, servers), read_from: { table: 'cmdb_ci_server', query: null },
            },
            network_metrics: {
                total: adapters, with_ip: adapterIp, with_mac: mac,
                ip_completeness: share(adapterIp, adapters), mac_completeness: share(mac, adapters),
                read_from: { table: 'cmdb_ci_network_adapter', query: null },
            },
        };
    }
    /**
     * Create a change request
     */
    async createChangeRequest(params) {
        await this.authenticate();
        logger.info('Creating change request');
        const url = `${this.baseUrl}/api/now/table/change_request`;
        try {
            const response = await this.request(url, {
                method: 'POST',
                body: JSON.stringify(params),
            });
            return response.result;
        }
        catch (error) {
            if (error instanceof ServiceNowError) {
                throw error;
            }
            throw new ServiceNowError(`Failed to create change request: ${error instanceof Error ? error.message : 'Unknown error'}`, 'QUERY_FAILED');
        }
    }
    /**
     * Create a record in any ServiceNow table
     */
    async createRecord(table, data) {
        validateTableName(table);
        await this.authenticate();
        logger.info(`Creating record in ${table}`);
        const url = `${this.baseUrl}/api/now/table/${table}`;
        try {
            let status;
            const response = await this.request(url, {
                method: 'POST',
                body: JSON.stringify(data),
            }, undefined, (r) => { status = r.status; });
            // ARC-09-C179 — an answer with no record in it is not a created record, whatever its status: the instance may
            // have discarded the insert. Refused here, with the status and the body, so no caller reports it as created.
            const record = typeof response === 'object' && response !== null ? response.result : undefined;
            if (!record || typeof record !== 'object' || !record.sys_id) {
                throw markMayBeDone(new ServiceNowError(`No record returned for the create on ${table} (HTTP ${status ?? 'unknown'}); body: `
                    + `${shownBody(response)}. The instance may have discarded the insert: read ${table} before adding it again.`, 'CREATE_FAILED', { status, table }));
            }
            return record;
        }
        catch (error) {
            if (error instanceof ServiceNowError)
                throw error;
            throw markMayBeDone(new ServiceNowError(`Failed to create record in ${table}: ${error instanceof Error ? error.message : 'Unknown error'}`, 'CREATE_FAILED'), error);
        }
    }
    /**
     * Update a record in any ServiceNow table
     */
    async updateRecord(table, sysId, data) {
        validateTableName(table);
        validateSysId(sysId);
        await this.authenticate();
        logger.info(`Updating record ${sysId} in ${table}`);
        const url = `${this.baseUrl}/api/now/table/${table}/${sysId}`;
        try {
            const response = await this.request(url, {
                method: 'PATCH',
                body: JSON.stringify(data),
            });
            return response.result;
        }
        catch (error) {
            if (error instanceof ServiceNowError)
                throw error;
            throw markMayBeDone(new ServiceNowError(`Failed to update record ${sysId} in ${table}: ${error instanceof Error ? error.message : 'Unknown error'}`, 'UPDATE_FAILED'), error);
        }
    }
    /**
     * Delete a record from any ServiceNow table.
     *
     * Attempts the API DELETE, then — on failure — classifies the cause and throws a
     * ServiceNowError whose message clearly explains *why* the delete failed. ServiceNow
     * returns HTTP 403 for both access-control (ACL) refusals and reference/cascade blocks,
     * so the status alone is insufficient; the cause is matched against the error message and
     * the nested `error.detail` field (which usually names the referencing table/field).
     */
    async deleteRecord(table, sysId) {
        validateTableName(table);
        validateSysId(sysId);
        await this.authenticate();
        logger.info(`Deleting record ${sysId} from ${table}`);
        const url = `${this.baseUrl}/api/now/table/${table}/${sysId}`;
        try {
            await this.request(url, { method: 'DELETE' });
        }
        catch (error) {
            // ARC-09-C322 — no answer, or a web page in place of one, refuses nothing. The classification reads the words of a refusal, and "aborted" is one of them.
            if (error instanceof ServiceNowError && (CLASSIFIED.includes(error.code) || error.code === 'AUTHENTICATION_FAILED'))
                throw error;
            const { code, message } = this.classifyDeleteFailure(error, table, sysId);
            const sn = error instanceof ServiceNowError ? error : undefined;
            const detail = sn && sn.details && typeof sn.details === 'object'
                ? sn.details.detail
                : undefined;
            logger.warn(`Delete failed (${code}) for ${table}/${sysId}: ${message}`);
            throw markMayBeDone(new ServiceNowError(message, code, {
                table,
                sysId,
                originalMessage: error instanceof Error ? error.message : 'Unknown error',
                detail,
            }), error);
        }
    }
    /**
     * Classify a delete failure into a clear category + explanation.
     * Categories: DELETE_NOT_FOUND, DELETE_CONSTRAINT, DELETE_ACL_DENIED, DELETE_FAILED.
     */
    classifyDeleteFailure(error, table, sysId) {
        const sn = error instanceof ServiceNowError ? error : undefined;
        const meta = sn && sn.details && typeof sn.details === 'object' ? sn.details : {};
        const status = meta.status;
        const detail = meta.detail;
        const haystack = `${sn?.message ?? (error instanceof Error ? error.message : '')} ${detail ?? ''}`.toLowerCase();
        const ACL = /acl|aborted|insufficient (rights|privilege)|not authorized|security|write operation .* not permitted|no permission|operation against file/;
        // ARC-09-C177: the instance words an ACL refusal "ACL Exception Delete Failed due to security constraints"
        // (PN-16). That wording decides before the constraint pattern, which no longer matches the bare word.
        const ACL_WORDING = /acl exception|security constraints/;
        const CONSTRAINT = /referenced by|cannot be deleted because|cascade|referential integrity|foreign|child record|in use by|dependent/;
        const NOT_FOUND = /no record|record not found|does not exist|not found/;
        const suffix = detail ? ` ServiceNow detail: ${detail}` : '';
        if (status === 404 || NOT_FOUND.test(haystack)) {
            return {
                code: 'DELETE_NOT_FOUND',
                message: `Cannot delete ${table}/${sysId}: the record does not exist (it may have already been deleted).`,
            };
        }
        if (!ACL_WORDING.test(haystack) && CONSTRAINT.test(haystack)) {
            return {
                code: 'DELETE_CONSTRAINT',
                message: `Cannot delete ${table}/${sysId}: it is referenced by other records (reference/cascade constraint). ` +
                    `Remove or reassign the dependent records first.${suffix}`,
            };
        }
        if (status === 403 || ACL.test(haystack)) {
            return {
                code: 'DELETE_ACL_DENIED',
                message: `Cannot delete ${table}/${sysId}: permission denied by ServiceNow access control (ACL). ` +
                    `Your account lacks delete rights on this table/record, or a Business Rule blocked the operation.${suffix}`,
            };
        }
        // The message already carries the detail since ARC-09-C176; it is added here only when it does not.
        const said = sn?.message ?? (error instanceof Error ? error.message : 'Unknown error');
        return {
            code: 'DELETE_FAILED',
            message: `Failed to delete ${table}/${sysId}: ${said}` + (detail && !said.includes(detail) ? ` (detail: ${detail})` : ''),
        };
    }
    /**
     * Call Now Assist / Generative AI endpoints (latest release). `changes`: false for a question, which is sent with POST and may be asked again.
     */
    async callNowAssist(endpoint, payload, changes = true) {
        await this.authenticate();
        logger.info(`Calling Now Assist endpoint: ${endpoint}`);
        const url = `${this.baseUrl}${endpoint}`;
        try {
            const response = await this.request(url, {
                method: 'POST',
                body: JSON.stringify(payload),
            }, undefined, undefined, undefined, changes);
            return response;
        }
        catch (error) {
            if (error instanceof ServiceNowError)
                throw error;
            throw new ServiceNowError(`Now Assist call failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'NOW_ASSIST_ERROR');
        }
    }
    /** ARC-09-C340 - the answer of an address that is no table, read with a GET. */
    async readAddress(path) {
        await this.authenticate();
        logger.info(`Reading ${path}`);
        return await this.request(`${this.baseUrl}${path}`);
    }
    /**
     * ARC-09-C340 - configuration items through identification and reconciliation, all of them with one request, and the engine's word for each
     * (`markdown/api-reference/rest-apis/c_IdentifyReconcileAPI.md`). `simulate` asks what it would do: that commits nothing, so it may be sent again
     * like a read.
     */
    async identifyAndReconcile(items, source, simulate = false) {
        for (const { className } of items)
            validateTableName(className);
        await this.authenticate();
        logger.info(`Sending ${items.length} item(s) through identification and reconciliation${simulate ? ' (simulated)' : ''}`);
        const url = `${this.baseUrl}/api/now/identifyreconcile${simulate ? '/query' : ''}?sysparm_data_source=${encodeURIComponent(source)}`;
        const answer = await this.request(url, { method: 'POST', body: JSON.stringify({ items }) }, undefined, undefined, undefined, !simulate);
        return answer?.result ?? {};
    }
    /**
     * The CI/CD API, `/api/sn_cicd/<path>` (ARC-09-C94). The endpoints the ATF tools call take their arguments in
     * the query string and carry no request body ("Request body ... None" on those pages), and they answer
     * `{ result: {...} }`; this returns the `result`
     * (vendor/ServiceNowDocs/markdown/api-reference/rest-apis/cicd-api.md). The batch install takes a JSON body
     * (ARC-09-C312): `body`, sent as `application/json`, for the one POST that has one.
     *
     * `retries` can only lower the client's own policy, as everywhere else: the call that STARTS
     * something is sent once, because a retry after an answer lost on the way back starts it twice.
     */
    async callCicd(method, path, query = {}, retries, body) {
        await this.authenticate();
        const qs = new URLSearchParams(query).toString();
        const url = `${this.baseUrl}/api/sn_cicd/${path}${qs ? `?${qs}` : ''}`;
        logger.info(`Calling the CI/CD API: ${method} /api/sn_cicd/${path}`);
        const response = await this.request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, retries);
        return response?.result ?? {};
    }
    /**
     * One aggregate over a table, for each value of `groupBy` when there is one (the Aggregate API,
     * `markdown/api-reference/rest-apis/c_AggregateAPI.md`). COUNT is a flag of its own there; the other four take the field
     * they are computed over (`aggregateAsked` refuses a call without one). ARC-09-C186: this always asked for the count.
     * `within`: asked once, and waited for this many milliseconds.
     */
    async runAggregateQuery(table, { groupBy, aggregate = 'COUNT', field, query, within } = {}) {
        validateTableName(table);
        if (query)
            validateQuery(query);
        await this.authenticate();
        const params = new URLSearchParams();
        if (groupBy)
            params.set('sysparm_group_by', groupBy);
        const filter = withoutOrder(query);
        if (filter)
            params.set('sysparm_query', filter);
        if (aggregate === 'COUNT')
            params.set('sysparm_count', 'true');
        else
            params.set(`sysparm_${aggregate.toLowerCase()}_fields`, field ?? '');
        const url = `${this.baseUrl}/api/now/stats/${table}?${params.toString()}`;
        try {
            const response = await this.request(url, {}, within === undefined ? undefined : 0, undefined, within);
            // A page of a web server, or a body without a result, is no answer: taken for one, it would be a month without records.
            if (response?.result === undefined) {
                throw new ServiceNowError(`The instance answered the aggregate over "${table}" without a result.`, 'QUERY_FAILED');
            }
            return response.result;
        }
        catch (error) {
            if (error instanceof ServiceNowError)
                throw error;
            throw new ServiceNowError(`Aggregate query failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'QUERY_FAILED');
        }
    }
    /**
     * How many records of a table match a query: the instance's count, never the length of a page (ARC-09-C186). An error
     * is the caller's to see, and so is an answer that holds no number. A figure can be made of several counts, so the error
     * says which table it was.
     */
    async countRecords(table, query, within) {
        let result;
        try {
            result = await this.runAggregateQuery(table, { query, within });
        }
        catch (error) {
            if (!(error instanceof ServiceNowError))
                throw error;
            throw new ServiceNowError(`Could not count "${table}": ${error.message}`, error.code, error.details);
        }
        const count = String(result?.stats?.count ?? '').trim();
        if (!/^\d+$/.test(count)) {
            throw new ServiceNowError(`Could not count "${table}": the instance answered without a number.`, 'QUERY_FAILED');
        }
        return Number(count);
    }
    /**
     * Refuses a field that the table does not have, before a figure is made with it. An instance ignores the part of a query
     * that it cannot read, a wrong field name for one, and answers with the rest
     * (`markdown/api-reference/rest-api-explorer/c_RESTAPI.md`): the count would be that of the whole table. Asked for the records
     * that are both empty and not empty in one field, it finds none or a few, and all of them when it ignored the name
     * (ARC-09-C186, C344). `advice` is for a tool that chose the name itself: its caller has none to check.
     */
    async checkField(table, field, advice = 'Check the name.') {
        columnName(field);
        const both = await this.countRecords(table, `${field}ISEMPTY^${field}ISNOTEMPTY`);
        if (both > 0 && isWhole(both, await this.countRecords(table))) {
            throw new ServiceNowError(`The instance ignored the field "${field}": the table "${table}" does not seem to have it, and the `
                + `answer would be made from the whole table. ${advice}`, 'INVALID_REQUEST');
        }
    }
    /**
     * The other half of `checkField`, for an answer that came out as nothing. With `glide.invalid_query.returns_no_rows` an instance answers a query that
     * it cannot read with no rows (the same page), so a wrong name gives 0 to `checkField` too, and to the figure. In a field that the table has, every
     * record is empty or not empty: none of them, while the table holds records, says that the name was refused.
     */
    async confirmNothing(table, field, advice = 'Check the name.') {
        if (await this.countRecords(table, `${field}ISEMPTY^OR${field}ISNOTEMPTY`) === 0 && await this.countRecords(table) > 0) {
            throw new ServiceNowError(`The instance finds nothing with the field "${field}": the table "${table}" holds records and does not seem to have it. `
                + advice, 'INVALID_REQUEST');
        }
    }
    /**
     * Whether this instance leaves out of a query what it cannot read, which is the default, or answers the whole of it with no rows
     * (`glide.invalid_query.returns_no_rows`: `markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). Learnt once for the session, from a
     * count with a name that no table has, on a table that holds somebody on every instance. Null: it could not be learnt (ARC-09-C344).
     */
    leavesOut(limitMs) {
        this.unreadLeftOut ??= (async () => {
            const both = await this.countRecords('sys_user', `${NO_COLUMN}ISEMPTY^${NO_COLUMN}ISNOTEMPTY`, limitMs);
            return both > 0 || (await this.countRecords('sys_user', undefined, limitMs) > 0 ? false : null);
        })().catch((error) => {
            if (!(error instanceof ServiceNowError) || !BARS.includes(error.code))
                this.unreadLeftOut = undefined;
            return null;
        });
        return this.unreadLeftOut;
    }
    /**
     * The part of a filter that came from the caller of a tool, held against the instance (ARC-09-C344): `checkField` and `confirmNothing` for each
     * name in it, once for the session. All counts go out together, after the answer that they are about, so that a refused sign-in is met
     * once. `nothing`: that answer came out as nothing. Then the table may be empty, a count says nothing about a name, and none is remembered.
     * `rows`: what the answer shows. A name with a value in one of them needs no count; one that is empty in all of them may be a column that is
     * shown and not filtered by. `more`: lists of names beside the filter.
     *
     * `unasked`: conditions that the tool added by itself.
     *
     * A name that is proven absent is refused, but for one that stands only in `unasked`: then those conditions are given back, to be left out.
     * Whatever else happens to a count, the call goes on, and the part is named as not checked.
     */
    async checkFilter(table, asked, { nothing = false, rows = [], more = [], unasked = [] } = {}) {
        const { names, unread } = namesIn(asked ?? '', more);
        const key = (name) => `${table} ${name}`;
        const unseen = names.filter((name) => this.filterNames.get(key(name)) !== 'there' && !rows.some((row) => textOf(row[name]) !== ''));
        const journals = unseen.flatMap((name) => journalNote(table, name) ?? []);
        const unknown = unseen.filter((name) => !columnOf(table, name) && !journalNote(table, name));
        const barred = unknown.filter((name) => this.filterNames.has(key(name)));
        const asking = unknown.filter((name) => !barred.includes(name));
        const now = asking.slice(0, NAMES_A_CALL);
        const limit = Math.min(CHECK_LIMIT_MS, this.requestTimeoutMs);
        const counts = async (query, of) => {
            const found = new Map();
            await Promise.all(of.map(async (name) => {
                try {
                    found.set(name, await this.countRecords(table, query(name), limit));
                }
                catch (error) {
                    if (error instanceof ServiceNowError && BARS.includes(error.code))
                        this.filterNames.set(key(name), 'barred');
                }
            }));
            return found;
        };
        /** The records of the table, for a refusal only; null when they could not be counted. */
        const ofTable = () => this.countRecords(table, undefined, limit).catch(() => null);
        const both = await counts((name) => `${name}ISEMPTY^${name}ISNOTEMPTY`, now);
        const some = now.filter((name) => both.get(name) > 0);
        const size = some.length === 0 ? 0 : await ofTable();
        let wrong = size === null ? [] : some.filter((name) => isWhole(both.get(name), size));
        let open = now.filter((name) => !both.has(name) || (size === null && some.includes(name)));
        let there = now.filter((name) => !wrong.includes(name) && !open.includes(name));
        // Where an unreadable name is left out, 0 says that the table has it. Where it empties the answer, 0 says nothing, whatever figure came back:
        // then every record has to be empty or not empty in the field.
        const zero = there.filter((name) => both.get(name) === 0);
        const noRows = wrong.length === 0 && zero.length > 0 && await this.leavesOut(limit) !== true;
        if (noRows) {
            const either = await counts((name) => `${name}ISEMPTY^OR${name}ISNOTEMPTY`, zero);
            const none = zero.filter((name) => either.get(name) === 0);
            open = [...open, ...zero.filter((name) => !either.has(name))];
            there = there.filter((name) => !zero.includes(name) || either.get(name) > 0);
            // A table without records says nothing about its columns, and nothing is what the filter finds there.
            const held = none.length === 0 ? 0 : await ofTable();
            // On which side a record without the reference stands is on no page, so a name through a reference is not proven absent.
            wrong = held ? none.filter((name) => !name.includes('.')) : [];
            if (held !== 0)
                open = [...open, ...none.filter((name) => !wrong.includes(name))];
        }
        for (const name of there)
            if (!nothing || noRows || !zero.includes(name))
                this.filterNames.set(key(name), 'there');
        if (wrong.length > 0) {
            const theirs = namesIn(asked ?? '').names;
            const own = unasked.filter((condition) => namesIn(condition).names.every((name) => wrong.includes(name) && !theirs.includes(name)));
            const refused = wrong.filter((name) => !own.some((condition) => namesIn(condition).names.includes(name)));
            if (refused.length === 0)
                return { unasked: own };
            const named = [];
            for (const name of refused)
                named.push({ name, ...await this.nearName(table, name, limit) });
            throw new ServiceNowError(refusal(table, named, noRows), 'INVALID_REQUEST');
        }
        const left = [...unread, ...journals, ...barred, ...open, ...asking.slice(NAMES_A_CALL)];
        return left.length > 0 ? { filter_not_checked: left } : {};
    }
    /** The same for a figure, which is not sorted: `result` is what came back, and `columns` are those that it is grouped by or made of. */
    async checkFigure(table, asked, result, columns = []) {
        return this.checkFilter(table, withoutOrder(asked), { nothing: noFigure(result), more: columns });
    }
    /** For the words of a refusal: the columns near a name, as one row of the table shows them; through a reference, the part that is wrong. */
    async nearName(table, name, limitMs) {
        const parts = name.split('.');
        try {
            for (let at = table, i = 0; i < parts.length; i += 1) {
                const part = parts[i];
                const last = i === parts.length - 1;
                const query = new URLSearchParams({ sysparm_limit: '1', ...(last ? {} : { sysparm_query: `${part}ISNOTEMPTY` }) });
                const { result: [row] = [] } = await this.request(`${this.baseUrl}/api/now/table/${at}?${query}`, {}, 0, undefined, limitMs);
                if (!row)
                    break;
                /** The table that a reference points to. */
                const to = (column) => /\/table\/(\w+)\//.exec(String(row[column]?.link))?.[1];
                const path = parts.slice(0, i).map((before) => `${before}.`).join('');
                if (!(part in row)) {
                    return { near: nearest(part, Object.keys(row)).map((column) => `${path}${column}${to(column)
                            ? ` (a reference to ${to(column)}; ${path}${column}.<column> filters by one of its columns)` : ''}`) };
                }
                if (last)
                    return { near: [], shown: true };
                if (!to(part))
                    break;
                at = to(part);
            }
        }
        catch { /* The refusal stands without them. */ }
        return { near: [] };
    }
    /**
     * Upload a file to a record (the Attachment API, `markdown/api-reference/rest-apis/c_AttachmentAPI.md`). The content is
     * base64, with or without `data:<type>;base64,` in front; what goes out is the bytes. The answer is the stored record,
     * with `warnings` when its size is not the size that was sent (ARC-09-C342).
     */
    async uploadAttachment(table, recordSysId, fileName, contentType, contentBase64) {
        const bytes = fileBytes(contentBase64);
        await this.authenticate();
        const url = `${this.baseUrl}/api/now/attachment/file?table_name=${encodeURIComponent(table)}&table_sys_id=${encodeURIComponent(recordSysId)}&file_name=${encodeURIComponent(fileName)}`;
        logger.info(`Uploading attachment "${fileName}" to ${table}:${recordSysId}`);
        try {
            let status;
            const answer = await this.request(url, {
                method: 'POST',
                headers: { 'Content-Type': contentType },
                body: bytes,
            }, 0, (r) => { status = r.status; });
            const record = typeof answer === 'object' && answer !== null ? answer.result : undefined;
            if (!record?.sys_id) {
                throw markMayBeDone(new ServiceNowError(`No attachment returned for the upload to ${table}:${recordSysId} (HTTP ${status ?? 'unknown'}); body: `
                    + shownBody(answer), 'ATTACHMENT_UPLOAD_FAILED', { status }));
            }
            const size = String(record.size_bytes ?? '');
            return size === String(bytes.length) ? record : { ...record, warnings: [{
                        code: 'VALUE_NOT_AS_SENT', table: 'sys_attachment', sys_id: record.sys_id, field: 'size_bytes',
                        message: `sys_attachment.size_bytes is ${size || 'not shown in the answer'}, and ${bytes.length} bytes were sent. The `
                            + 'attachment exists: look at it and, if the file is not whole, remove it and upload the file again: a second upload '
                            + 'does not replace the first.',
                    }] };
        }
        catch (error) {
            const failed = error instanceof ServiceNowError ? error : markMayBeDone(new ServiceNowError(`Failed to upload attachment: ${error instanceof Error ? error.message : 'Unknown error'}`, 'ATTACHMENT_UPLOAD_FAILED'), error);
            const { status = 0 } = (failed.details ?? {});
            // An answer 4xx is a plain no. After anything else the file may be there, which is why it is sent once.
            if (!(status >= 400 && status < 500)) {
                failed.message = `${failed.message.replace(/\.?$/, '.')} Look in sys_attachment before you send the file again: a second `
                    + 'upload makes a second attachment.';
            }
            throw failed;
        }
    }
    /**
     * Execute multiple REST API operations in a single HTTP call (Batch API).
     * Uses /api/now/v1/batch endpoint. Up to 50 operations per batch.
     */
    async batchRequest(operations) {
        await this.authenticate();
        logger.info(`Executing batch request with ${operations.length} operations`);
        if (operations.length > 50) {
            throw new ServiceNowError('Maximum 50 operations per batch request', 'INVALID_REQUEST');
        }
        const batchPayload = {
            batch_request_id: `snowarch_${Date.now()}`,
            rest_requests: operations.map(op => ({
                id: op.id,
                method: op.method,
                url: op.url.startsWith('/') ? op.url : `/${op.url}`,
                headers: [
                    { name: 'Content-Type', value: 'application/json' },
                    { name: 'Accept', value: 'application/json' },
                ],
                ...(op.body ? { body: encodeBatchBody(op.body) } : {}),
            })),
        };
        const url = `${this.baseUrl}/api/now/v1/batch`;
        try {
            const response = await this.request(url, {
                method: 'POST',
                body: JSON.stringify(batchPayload),
            }, undefined, undefined, undefined, operations.some(({ method }) => String(method).toUpperCase() !== 'GET'));
            // Each item's body is Base64 (see decodeBatchBody); `id` and `status_code` are kept as they were.
            const results = (response.serviced_requests || []).map((r) => ({
                id: r.id,
                status_code: r.status_code,
                body: decodeBatchBody(r.body),
            }));
            // `unserviced_requests`: the ids the platform did not process because the batch reached a size or
            // processing limit. Without this a cut batch returned fewer results than operations, with no word
            // that the missing ones had not run - and in a batch of writes, that is the dangerous half.
            const unserviced = (Array.isArray(response.unserviced_requests) ? response.unserviced_requests : [])
                .map((u) => (u !== null && typeof u === 'object' ? u.id : u))
                .filter((u) => u !== undefined && u !== null)
                .map((u) => String(u));
            return {
                batch_id: batchPayload.batch_request_id,
                total: operations.length,
                results,
                unserviced,
                ...(unserviced.length > 0 ? {
                    note: `${unserviced.length} of ${operations.length} operation(s) were not processed because the batch `
                        + `reached a size or processing limit: ${unserviced.join(', ')}. They have not been run; send them `
                        + 'again in a smaller batch after checking which of the others took effect.',
                } : {}),
            };
        }
        catch (error) {
            if (error instanceof ServiceNowError)
                throw error;
            throw markMayBeDone(new ServiceNowError(`Batch request failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'BATCH_FAILED'), error);
        }
    }
    // client.executeScript was removed by ARC-04-S08. It posted to sys_script_execution, an
    // endpoint that does not exist on a PDI; the two tools that used it are now [Unsupported]
    // stubs that fail before any HTTP rather than after a 404.
    /**
     * Natural language update (simplified implementation)
     */
    async naturalLanguageUpdate(_instruction, _table) {
        // This is a simplified implementation - a full version would parse
        // the instruction to extract record identifier and field updates
        logger.warn('Natural language update is experimental and requires manual parsing');
        throw new ServiceNowError('Natural language update requires custom parsing logic - not yet implemented', 'NOT_IMPLEMENTED');
    }
}
