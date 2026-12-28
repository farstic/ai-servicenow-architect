import type { CicdResult, ServiceNowConfig, QueryRecordsParams, QueryRecordsResponse, ServiceNowRecord } from './types.js';
import type { ErrorCodeName } from '../errors/codes.js';
/** The code of an answer that is not 2xx: of a request, and of one item of a batch (ARC-09-C342). `text` is what the answer says. */
export declare function codeOfStatus(status: number, text: string): ErrorCodeName;
/** What the Aggregate API computes (`markdown/api-reference/rest-apis/c_AggregateAPI.md`), and what its field is to it, for the sentence that asks for one. */
declare const AGGREGATE_FIELD: {
    readonly SUM: "the numeric field to add up";
    readonly AVG: "the numeric field to average";
    readonly MIN: "the field whose lowest value you want";
    readonly MAX: "the field whose highest value you want";
};
export type Aggregate = 'COUNT' | keyof typeof AGGREGATE_FIELD;
/**
 * The function a tool's caller asked for, COUNT when none was, refused here when the instance could not be asked for it: before any call (ARC-09-C186).
 * `argument` is the tool's own name for the field.
 */
export declare function aggregateAsked(asked: unknown, field: unknown, argument: string): Aggregate;
/**
 * A tool's own conditions in every part of a caller's query. `^NQ` begins a new query, so a condition at one end holds for the first part, or for the
 * last, only; `^^` is a caret in a value. In front, they stand before `^EQ` and before the sort (ARC-09-C349). `^OR` belongs to the condition before
 * it: a part that begins with it would make the last of them one of two alternatives, so it is refused. `ORDERBY` begins with the same two letters
 * and is a sort. Without a condition of its own the query goes out as it is (ARC-09-C352).
 */
export declare function inEveryPart(query: string | undefined, own: string | string[]): string | undefined;
/** The query without these conditions, in each of its parts (ARC-09-C349); nothing when none is left. `^^` is a caret in a value and separates nothing. */
export declare function withoutConditions(query: string | undefined, conditions: readonly string[]): string | undefined;
/** Validate and sanitize ServiceNow encoded query strings */
export declare function validateQuery(query: string): string;
/**
 * ARC-09-C125 — a query's page size: the instance's `maxRecords`, this when the store sets none, and never more
 * than `MAX_PAGE`. Exported because `snow_core_records_query`'s description states both, from here, so the
 * advertised default cannot drift from the one sent again (it said "default: 10" while this sent 100).
 */
export declare const DEFAULT_MAX_RECORDS = 100;
export declare const MAX_PAGE = 1000;
export declare class ServiceNowClient {
    private baseUrl;
    private authMethod;
    private authMode;
    private oauthConfig?;
    private basicConfig?;
    private maxRetries;
    private retryDelayMs;
    private requestTimeoutMs;
    private limitBody;
    /** For impersonation mode: user sys_id to pass in X-Sn-Impersonate */
    private impersonateUserSysId?;
    /** For per-user mode: pre-loaded token overrides service-account auth */
    private perUserBearerToken?;
    private accessToken?;
    private tokenExpiry?;
    /** ARC-09-C344 — `table name`: the instance has the name, or this account may not ask. Lasts as long as the session with the instance. */
    private readonly filterNames;
    /** ARC-09-C344 — what `leavesOut` found, or is about to find. */
    private unreadLeftOut?;
    constructor(config: ServiceNowConfig);
    /**
     * Return a copy of this client configured to run as a specific user.
     * Used for per-request user context switching without mutating the shared client.
     */
    withUser(options: {
        sysId?: string;
        bearerToken?: string;
    }): ServiceNowClient;
    /**
     * Authenticate with ServiceNow using OAuth or Basic Auth
     */
    private authenticate;
    /**
     * Get authorization header for requests.
     * Per-user mode returns the user's own Bearer token directly.
     * Impersonation and service-account modes use the configured service account.
     */
    private getAuthHeader;
    /**
     * Returns the X-Sn-Impersonate header value if impersonation mode is active.
     * ServiceNow executes the request in the context of the named user's roles/ACLs.
     */
    private getImpersonateHeader;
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
    private request;
    /**
     * Query records from a ServiceNow table
     */
    queryRecords(params: QueryRecordsParams): Promise<QueryRecordsResponse>;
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
    getAuthUsername(): string | undefined;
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
    private maskQuery;
    getRecord(table: string, sysId: string, fields?: string, displayValue?: 'all'): Promise<ServiceNowRecord>;
    /**
     * Search CMDB configuration items
     */
    searchCmdbCi(query?: string, limit?: number): Promise<QueryRecordsResponse>;
    /**
     * Get a specific CMDB configuration item
     */
    getCmdbCi(ciSysId: string, fields?: string): Promise<ServiceNowRecord>;
    /**
     * List relationships for a CI
     */
    listRelationships(ciSysId: string): Promise<any>;
    /**
     * List discovery schedules
     */
    listDiscoverySchedules(activeOnly?: boolean): Promise<any>;
    /**
     * List MID servers
     */
    listMidServers(activeOnly?: boolean): Promise<any>;
    /**
     * List active events
     */
    listActiveEvents(query?: string, limit?: number): Promise<QueryRecordsResponse>;
    /**
     * Get CMDB health dashboard metrics: counts of the instance, never of the rows of a page (ARC-09-C329).
     */
    cmdbHealthDashboard(): Promise<any>;
    /**
     * Create a change request
     */
    createChangeRequest(params: any): Promise<ServiceNowRecord>;
    /**
     * Create a record in any ServiceNow table
     */
    createRecord(table: string, data: Record<string, any>): Promise<ServiceNowRecord>;
    /**
     * Update a record in any ServiceNow table
     */
    updateRecord(table: string, sysId: string, data: Record<string, any>): Promise<ServiceNowRecord>;
    /**
     * Delete a record from any ServiceNow table.
     *
     * Attempts the API DELETE, then — on failure — classifies the cause and throws a
     * ServiceNowError whose message clearly explains *why* the delete failed. ServiceNow
     * returns HTTP 403 for both access-control (ACL) refusals and reference/cascade blocks,
     * so the status alone is insufficient; the cause is matched against the error message and
     * the nested `error.detail` field (which usually names the referencing table/field).
     */
    deleteRecord(table: string, sysId: string): Promise<void>;
    /**
     * Classify a delete failure into a clear category + explanation.
     * Categories: DELETE_NOT_FOUND, DELETE_CONSTRAINT, DELETE_ACL_DENIED, DELETE_FAILED.
     */
    private classifyDeleteFailure;
    /**
     * Call Now Assist / Generative AI endpoints (latest release). `changes`: false for a question, which is sent with POST and may be asked again.
     */
    callNowAssist(endpoint: string, payload: Record<string, any>, changes?: boolean): Promise<any>;
    /** ARC-09-C340 - the answer of an address that is no table, read with a GET. */
    readAddress(path: string): Promise<unknown>;
    /**
     * ARC-09-C340 - configuration items through identification and reconciliation, all of them with one request, and the engine's word for each
     * (`markdown/api-reference/rest-apis/c_IdentifyReconcileAPI.md`). `simulate` asks what it would do: that commits nothing, so it may be sent again
     * like a read.
     */
    identifyAndReconcile(items: Array<{
        className: string;
        values: Record<string, unknown>;
        settings: Record<string, boolean>;
    }>, source: string, simulate?: boolean): Promise<{
        items?: unknown;
        additionalCommittedItems?: unknown;
    }>;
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
    callCicd(method: 'GET' | 'POST', path: string, query?: Record<string, string>, retries?: number, body?: Record<string, unknown>): Promise<CicdResult>;
    /**
     * One aggregate over a table, for each value of `groupBy` when there is one (the Aggregate API,
     * `markdown/api-reference/rest-apis/c_AggregateAPI.md`). COUNT is a flag of its own there; the other four take the field
     * they are computed over (`aggregateAsked` refuses a call without one). ARC-09-C186: this always asked for the count.
     * `within`: asked once, and waited for this many milliseconds.
     */
    runAggregateQuery(table: string, { groupBy, aggregate, field, query, within }?: {
        groupBy?: string;
        aggregate?: Aggregate;
        field?: string;
        query?: string;
        within?: number;
    }): Promise<any>;
    /**
     * How many records of a table match a query: the instance's count, never the length of a page (ARC-09-C186). An error
     * is the caller's to see, and so is an answer that holds no number. A figure can be made of several counts, so the error
     * says which table it was.
     */
    countRecords(table: string, query?: string, within?: number): Promise<number>;
    /**
     * Refuses a field that the table does not have, before a figure is made with it. An instance ignores the part of a query
     * that it cannot read, a wrong field name for one, and answers with the rest
     * (`markdown/api-reference/rest-api-explorer/c_RESTAPI.md`): the count would be that of the whole table. Asked for the records
     * that are both empty and not empty in one field, it finds none or a few, and all of them when it ignored the name
     * (ARC-09-C186, C344). `advice` is for a tool that chose the name itself: its caller has none to check.
     */
    checkField(table: string, field: string, advice?: string): Promise<void>;
    /**
     * The other half of `checkField`, for an answer that came out as nothing. With `glide.invalid_query.returns_no_rows` an instance answers a query that
     * it cannot read with no rows (the same page), so a wrong name gives 0 to `checkField` too, and to the figure. In a field that the table has, every
     * record is empty or not empty: none of them, while the table holds records, says that the name was refused.
     */
    confirmNothing(table: string, field: string, advice?: string): Promise<void>;
    /**
     * Whether this instance leaves out of a query what it cannot read, which is the default, or answers the whole of it with no rows
     * (`glide.invalid_query.returns_no_rows`: `markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). Learnt once for the session, from a
     * count with a name that no table has, on a table that holds somebody on every instance. Null: it could not be learnt (ARC-09-C344).
     */
    private leavesOut;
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
    checkFilter(table: string, asked: string | null | undefined, { nothing, rows, more, unasked }?: {
        nothing?: boolean;
        rows?: ReadonlyArray<Record<string, unknown>>;
        more?: Array<string | undefined>;
        unasked?: readonly string[];
    }): Promise<{
        filter_not_checked?: string[];
        unasked?: string[];
    }>;
    /** The same for a figure, which is not sorted: `result` is what came back, and `columns` are those that it is grouped by or made of. */
    checkFigure(table: string, asked: string | undefined, result: unknown, columns?: Array<string | undefined>): Promise<{
        filter_not_checked?: string[];
    }>;
    /** For the words of a refusal: the columns near a name, as one row of the table shows them; through a reference, the part that is wrong. */
    private nearName;
    /**
     * Upload a file to a record (the Attachment API, `markdown/api-reference/rest-apis/c_AttachmentAPI.md`). The content is
     * base64, with or without `data:<type>;base64,` in front; what goes out is the bytes. The answer is the stored record,
     * with `warnings` when its size is not the size that was sent (ARC-09-C342).
     */
    uploadAttachment(table: string, recordSysId: string, fileName: string, contentType: string, contentBase64: string): Promise<any>;
    /**
     * Execute multiple REST API operations in a single HTTP call (Batch API).
     * Uses /api/now/v1/batch endpoint. Up to 50 operations per batch.
     */
    batchRequest(operations: Array<{
        id: string;
        method: string;
        url: string;
        body?: any;
    }>): Promise<any>;
    /**
     * Natural language update (simplified implementation)
     */
    naturalLanguageUpdate(_instruction: string, _table: string): Promise<any>;
}
export {};
