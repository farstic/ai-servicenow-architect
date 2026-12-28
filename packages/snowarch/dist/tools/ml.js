// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Machine Learning tools — anomaly detection, change risk prediction,
 * incident forecasting, model training, NLU analysis, process optimization.
 *
 * NOTE: Does NOT duplicate existing Now Assist tools (categorize_incident,
 * suggest_resolution, ai_search, get_pi_models). These ML tools focus on
 * ServiceNow Predictive Intelligence and ML Workbench capabilities.
 *
 * ServiceNow tables: ml_solution, ml_solution_version, sys_cs_conversation
 */
import { onlySysId } from './one-record.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer, nothingCame, pageOf, wordNotChecked } from '../utils/list-page.js';
import { mustShow, numberOf, textOf } from '../utils/record-values.js';
import { STATES, choiceOf, filterByLabel, shown } from './states.js';
import { columnName, inQuery } from '../utils/query-value.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
/**
 * How the records of a table end, and the field that says when. An incident is resolved before it is closed, and only it has these two states and
 * `resolved_at` (`markdown/it-service-management/benchmarks/t_ConfigResIncBenchKPIs-cf.md:17`); a task of any other class is no longer active and has
 * `closed_at`. The states of an incident on every table found no change at all (ARC-09-C346).
 */
const endOf = (table) => (table === 'incident' ? { query: 'stateIN6,7', at: 'resolved_at' } : { query: 'active=false', at: 'closed_at' });
export function mlToolManifest() {
    return [
        {
            name: 'snow_ml_change_risk_predict',
            description: 'The risk of a change request: with change_sys_id its own, else the one that most of the newest 100 '
                + 'changes of the same type and category have, with the count of each',
            inputSchema: {
                type: 'object',
                properties: {
                    change_sys_id: { type: 'string', description: 'Change request sys_id to evaluate' },
                    type: { type: 'string', description: 'Change type: normal, standard, emergency' },
                    category: { type: 'string', description: 'Change category' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_anomalies_detect',
            description: 'Run anomaly detection on operational metrics (alert volume, incident trends, etc.): the mean and the standard '
                + 'deviation of the newest 1,000 records that were created in the period, and the records that lie beyond the threshold',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table to analyze (e.g. incident, sn_agent_alert)' },
                    field: { type: 'string', description: 'Numeric field to analyse (e.g. priority, reassignment_count)' },
                    days: { type: 'number', description: 'Look-back period in days (default 30)' },
                    threshold: { type: 'number', description: 'Standard deviations for anomaly threshold (default 2)' },
                },
                required: ['table', 'field'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_incidents_forecast',
            description: 'Forecast incident volume for the next N days based on historical trends',
            inputSchema: {
                type: 'object',
                properties: {
                    days_ahead: { type: 'number', description: 'Number of days to forecast (default 7)' },
                    category: { type: 'string', description: 'Filter by category: its label on this instance, or the value that is stored' },
                    priority: { type: 'string', description: 'Filter by priority: its label on this instance (for example 2 - High), or the number that is stored' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_incident_classifier_train',
            description: 'Trigger training of the incident classification ML solution. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    solution_name: { type: 'string', description: 'ML solution name (default auto-detect)' },
                },
                required: [],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_ml_change_risk_train',
            description: 'Trigger training of the change risk prediction ML model. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    solution_name: { type: 'string', description: 'ML solution name (default auto-detect)' },
                },
                required: [],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_ml_anomaly_detector_train',
            description: notOverRestText('snow_ml_anomaly_detector_train'),
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Target table for anomaly detection' },
                    field: { type: 'string', description: 'Numeric field to train on' },
                },
                required: ['table', 'field'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_ml_model_evaluate',
            description: 'Get accuracy, training status, and metrics for a trained ML solution',
            inputSchema: {
                type: 'object',
                properties: {
                    model_sys_id: { type: 'string', description: 'ML solution sys_id' },
                },
                required: ['model_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_model_training_history_read',
            description: 'Get training run history and accuracy trends for an ML solution over time',
            inputSchema: {
                type: 'object',
                properties: {
                    model_sys_id: { type: 'string', description: 'ML solution sys_id' },
                    days: { type: 'number', description: 'Look-back period (default 90)' },
                },
                required: ['model_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_virtual_agent_nlu_exec',
            description: 'The share of the newest 500 Virtual Agent conversations of a period whose state is completed or resolved. No figures on fallback and on NLU',
            inputSchema: {
                type: 'object',
                properties: {
                    topic_sys_id: { type: 'string', description: 'VA topic sys_id (optional, all topics if omitted)' },
                    days: { type: 'number', description: 'Analysis period in days (default 30)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_process_optimization_read',
            description: 'How long the tasks of a table took and how often they were reassigned: the average of the newest 1,000 that were created in the period '
                + 'and have ended. The level says how high the average of the reassignments is (over 2 HIGH, over 1 MODERATE) and names no cause',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Process table to analyse (e.g. incident, change_request, sc_task)' },
                    days: { type: 'number', description: 'Analysis period (default 90)' },
                },
                required: ['table'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_similar_incidents_query',
            description: 'Find similar past incidents using keyword-based matching. Provide either an incident sys_id ' +
                '(to find similar incidents) or a short_description (for free-text matching). ' +
                'Of the newest 200 resolved incidents that hold at least one of the words it returns those that hold the most, ' +
                'the latest resolved first among equals.',
            inputSchema: {
                type: 'object',
                properties: {
                    incident_sys_id: { type: 'string', description: 'Sys_id of an existing incident to find similar ones for' },
                    short_description: { type: 'string', description: 'Free-text description to match against (required if no sys_id)' },
                    limit: { type: 'number', description: 'Max results to return (default 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ml_auto_categorize',
            description: 'Suggest a category for a record from its description: counts the words it shares with the newest 500 resolved or closed records of the same table, ' +
                'by category. A count of words, not a trained model: a suggestion for a person to confirm.',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Short description of the record to categorize' },
                    description: { type: 'string', description: 'Full description (optional, improves accuracy)' },
                    table: { type: 'string', description: 'Table to analyse (default "incident")' },
                },
                required: ['short_description'],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/** Starts the training of the solution that was found. What the instance refuses is an error: told as a result, a refused sign-in was followed by the next call. */
async function train(client, solutions, none) {
    const [solution] = solutions.records;
    if (!solution)
        throw nothingCame(solutions, `${none} Nothing was started.`);
    await client.callNowAssist(`/api/now/ml/solution/${textOf(solution.sys_id)}/train`, {});
    return { action: 'training_triggered', solution: solution.name, sys_id: solution.sys_id };
}
export async function dispatchMlAction(client, name, args) {
    switch (name) {
        case 'snow_ml_change_risk_predict': {
            if (args.change_sys_id) {
                const change = await client.getRecord('change_request', args.change_sys_id, 'number,risk,risk_value,impact,conflict_status', 'all');
                const risk = choiceOf(change.risk);
                return { change: args.change_sys_id, risk: risk ? shown(risk) : 'not shown', risk_value: textOf(change.risk_value), impact: textOf(change.impact), conflict_status: textOf(change.conflict_status),
                    summary: `The Risk field of ${textOf(change.number) || args.change_sys_id} says ${risk ? shown(risk) : 'nothing that this account can see'}. This is what stands in the record, and not a prediction.` };
            }
            const resp = await client.queryRecords({
                table: 'change_request',
                query: `type=${inQuery(args.type || 'normal')}${args.category ? `^category=${inQuery(args.category)}` : ''}`
                    + `^stateNOT IN${STATES.change_request.Canceled}`,
                orderBy: '-sys_created_on',
                limit: 100,
                fields: 'risk',
                displayValue: 'all',
            });
            // ARC-09-C337: a page does not agree with itself on the number of a moderate risk, 2 or 3
            // (`markdown/api-reference/rest-apis/change-management-api.md:2922-2930`, and the example at :831). So the
            // labels of the instance are counted, and no share of high risks is made up.
            const met = new Map();
            for (const { risk } of resp.records) {
                const has = choiceOf(risk);
                if (has)
                    met.set(has.value, { ...has, changes: (met.get(has.value)?.changes ?? 0) + 1 });
            }
            const risks = [...met.values()].sort((a, b) => b.changes - a.changes);
            const most = risks.filter((r) => r.changes === risks[0].changes);
            return {
                prediction_method: 'historical_analysis',
                rows_read: pageOf(resp),
                total_similar_changes: resp.total ?? null,
                risks_met: risks,
                predicted_risk: most.map((r) => r.label).join(' or ') || 'unknown',
            };
        }
        case 'snow_ml_anomalies_detect': {
            if (!args.table || !args.field)
                throw new ServiceNowError('table and field are required', 'INVALID_REQUEST');
            const days = args.days || 30;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            const resp = await client.queryRecords({ table: args.table, query: `sys_created_on>=${since}`, asked: `ORDERBY${columnName(args.field)}`,
                orderBy: '-sys_created_on', limit: 1000, fields: `${args.field},sys_created_on` });
            mustShow(resp.records, args.table, [args.field]);
            // A record without a value has none: taken for 0 it would pull the mean down and be an anomaly itself.
            const measured = resp.records.map((record) => ({ record, value: numberOf(record[args.field]) }))
                .filter((m) => m.value !== null);
            if (resp.count > 0 && measured.length === 0) {
                throw new ServiceNowError(`There is no number in "${args.field}" in any of the ${resp.count} record(s) of "${args.table}" that were read, so there is `
                    + 'nothing to compare: a date, a text or an empty field is none.', 'INVALID_REQUEST');
            }
            const mean = measured.reduce((sum, { value }) => sum + value, 0) / (measured.length || 1);
            const stdDev = Math.sqrt(measured.reduce((sum, { value }) => sum + (value - mean) ** 2, 0) / (measured.length || 1));
            const threshold = args.threshold || 2;
            const anomalies = measured.filter(({ value }) => Math.abs(value - mean) > threshold * stdDev).map(({ record }) => record);
            return { period_days: days, rows_read: pageOf(resp), total_records: resp.total ?? null, scanned: resp.count,
                records_with_a_number: measured.length,
                mean: measured.length > 0 ? Math.round(mean * 100) / 100 : null, std_dev: measured.length > 0 ? Math.round(stdDev * 100) / 100 : null, threshold_sigma: threshold,
                anomaly_count: anomalies.length, anomalies: anomalies.slice(0, 20) };
        }
        case 'snow_ml_incidents_forecast': {
            const lookback = 60;
            const daysAhead = args.days_ahead || 7;
            const since = new Date(Date.now() - lookback * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            let query = `sys_created_on>=${since}`;
            // As stored, or refused: `priority=High` counted none, and the forecast was 0 (ARC-09-C346).
            const unsure = [];
            if (args.category)
                query += `^${await filterByLabel(client, 'incident', 'category', args.category, unsure)}`;
            if (args.priority)
                query += `^${await filterByLabel(client, 'incident', 'priority', args.priority, unsure)}`;
            const total = await client.countRecords('incident', query);
            const dailyRate = total / lookback;
            return { historical_period_days: lookback, total_incidents: total, avg_daily_rate: Math.round(dailyRate * 10) / 10, forecast_days: daysAhead, forecast_total: Math.round(dailyRate * daysAhead), forecast_range: { low: Math.round(dailyRate * daysAhead * 0.7), high: Math.round(dailyRate * daysAhead * 1.3) },
                ...(unsure.length > 0 ? { word_not_checked: unsure, note: `${wordNotChecked(unsure)}.` } : {}) };
        }
        case 'snow_ml_incident_classifier_train': {
            requireWrite();
            const solutions = await client.queryRecords({ table: 'ml_solution', query: args.solution_name ? `name=${inQuery(args.solution_name)}` : 'solution_typeLIKEclassif^active=true', limit: 1, fields: 'sys_id,name,training_status' });
            return await train(client, solutions, 'No classification ML solution found. Enable Predictive Intelligence.');
        }
        case 'snow_ml_change_risk_train': {
            requireWrite();
            const solutions = await client.queryRecords({ table: 'ml_solution', query: args.solution_name ? `name=${inQuery(args.solution_name)}` : 'nameLIKEchange^active=true', limit: 1, fields: 'sys_id,name' });
            return await train(client, solutions, 'No change risk ML solution found.');
        }
        case 'snow_ml_anomaly_detector_train': {
            requireWrite();
            throw notOverRest('snow_ml_anomaly_detector_train');
        }
        case 'snow_ml_model_evaluate': {
            if (!args.model_sys_id)
                throw new ServiceNowError('model_sys_id is required', 'INVALID_REQUEST');
            const model = await client.getRecord('ml_solution', args.model_sys_id);
            return { name: model.name, type: model.solution_type, training_status: model.training_status, accuracy: model.accuracy, last_trained: model.last_trained, total_records_trained: model.training_record_count, active: model.active };
        }
        case 'snow_ml_model_training_history_read': {
            if (!args.model_sys_id)
                throw new ServiceNowError('model_sys_id is required', 'INVALID_REQUEST');
            const days = args.days || 90;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            const runs = await client.queryRecords({ table: 'ml_solution_version', query: `solution=${onlySysId(args.model_sys_id, 'model_sys_id')}^sys_created_on>=${since}`, limit: 50, fields: 'sys_id,version,accuracy,training_status,sys_created_on' });
            return listAnswer(runs, 'training_runs', { model_sys_id: args.model_sys_id, period_days: days });
        }
        case 'snow_ml_virtual_agent_nlu_exec': {
            const days = args.days || 30;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            let query = `sys_created_on>=${since}`;
            if (args.topic_sys_id)
                query += `^topic=${onlySysId(args.topic_sys_id, 'topic_sys_id')}`;
            const conversations = await client.queryRecords({ table: 'sys_cs_conversation', query, orderBy: '-sys_created_on', limit: 500,
                fields: 'state,topic,sys_created_on' });
            const scanned = conversations.count;
            const completed = conversations.records.filter((r) => r.state === 'completed' || r.state === 'resolved').length;
            return { period_days: days, rows_read: pageOf(conversations), total_conversations: conversations.total ?? null, scanned, completed,
                completion_rate: scanned > 0 ? `${Math.round((completed / scanned) * 100)}%` : 'N/A' };
        }
        case 'snow_ml_process_optimization_read': {
            if (!args.table)
                throw new ServiceNowError('table is required', 'INVALID_REQUEST');
            const days = args.days || 90;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            const end = endOf(args.table);
            const resp = await client.queryRecords({ table: args.table, query: `sys_created_on>=${since}^${end.query}`, asked: args.table === 'incident' ? undefined : end.query,
                orderBy: '-sys_created_on', limit: 1000, fields: `reassignment_count,sys_created_on,${end.at},assignment_group,priority` });
            mustShow(resp.records, args.table, ['reassignment_count', end.at]);
            const mean = (figures) => (figures.length > 0 ? figures.reduce((a, b) => a + b, 0) / figures.length : null);
            const round = (figure) => (figure === null ? null : Math.round(figure * 10) / 10);
            const hours = mean(resp.records.map((r) => (new Date(r[end.at]).getTime() - new Date(r.sys_created_on).getTime()) / 3600000).filter((h) => h > 0));
            const reassigned = mean(resp.records.map((r) => numberOf(r.reassignment_count)).filter((n) => n !== null));
            return { table: args.table, period_days: days, rows_read: pageOf(resp), resolved_records: resp.total ?? null, scanned: resp.count,
                ended_at: end.at,
                avg_resolution_hours: round(hours), avg_reassignments: round(reassigned),
                reassignments_level: reassigned === null ? null : reassigned > 2 ? 'HIGH' : reassigned > 1 ? 'MODERATE' : 'LOW',
                // Rows that this account may not read are counted and do not come.
                ...(resp.count === 0 && !resp.rows_left_out
                    ? { note: `No task of "${args.table}" that was created in the last ${days} days has ended: there is no average and no level.` } : {}) };
        }
        case 'snow_ml_similar_incidents_query': {
            const limit = args.limit || 10;
            let description = args.short_description || '';
            // If sys_id provided, fetch the incident's short_description first
            if (args.incident_sys_id) {
                const incident = await client.getRecord('incident', args.incident_sys_id);
                description = incident.short_description || description;
            }
            if (!description) {
                throw new ServiceNowError('Either incident_sys_id or short_description is required', 'INVALID_REQUEST');
            }
            // Tokenize into keywords (remove stop words and short tokens)
            const stopWords = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'can', 'shall', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'during', 'before', 'after', 'above', 'below', 'between', 'out', 'off', 'over', 'under', 'again', 'further', 'then', 'once', 'and', 'but', 'or', 'nor', 'not', 'no', 'so', 'if', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'they', 'them', 'their']);
            const keywords = description
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length > 2 && !stopWords.has(w));
            if (keywords.length === 0) {
                return { error: 'Could not extract meaningful keywords from the description' };
            }
            // Build LIKE query for each keyword (up to 5 keywords to avoid query overload)
            const topKeywords = keywords.slice(0, 5);
            // An encoded query has no brackets: ^OR binds to the condition before it (platform-user-interface/c_EncodedQueryStrings.md). With them the
            // first word was a field "(short_description", which an instance leaves out, and the last one was looked for with its bracket.
            const query = [
                'stateIN6,7',
                ...(args.incident_sys_id ? [`sys_id!=${onlySysId(args.incident_sys_id, 'incident_sys_id')}`] : []),
                topKeywords.map((kw) => `short_descriptionLIKE${inQuery(kw)}`).join('^OR'),
            ].join('^');
            const resp = await client.queryRecords({
                table: 'incident',
                query,
                orderBy: '-resolved_at',
                limit: 200,
                fields: 'sys_id,number,short_description,category,priority,resolved_at,close_code,close_notes',
            });
            // Rank by keyword match count
            const ranked = resp.records
                .map((r) => {
                const desc = (r.short_description || '').toLowerCase();
                const matchCount = topKeywords.filter((kw) => desc.includes(kw)).length;
                return { ...r, _match_score: matchCount };
            })
                .filter((r) => r._match_score > 0)
                .sort((a, b) => b._match_score - a._match_score)
                .slice(0, limit);
            return {
                source_description: description,
                keywords_used: topKeywords,
                rows_read: pageOf(resp),
                total_candidates: resp.total ?? null,
                ranked: resp.count,
                similar_incidents: ranked,
            };
        }
        case 'snow_ml_auto_categorize': {
            const shortDesc = args.short_description;
            if (!shortDesc)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const table = args.table || 'incident';
            const fullText = `${shortDesc} ${args.description || ''}`.toLowerCase();
            // Tokenize input
            const stopWords = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'and', 'but', 'or', 'not', 'no', 'it', 'its', 'this', 'that', 'i', 'me', 'my', 'we', 'you', 'your', 'they', 'them', 'their']);
            const inputKeywords = fullText
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length > 2 && !stopWords.has(w));
            // Query last 500 resolved records with categories
            const resp = await client.queryRecords({
                table,
                query: `${endOf(table).query}^categoryISNOTEMPTY`,
                asked: table === 'incident' ? undefined : `${endOf(table).query}^categoryISNOTEMPTY`,
                orderBy: '-sys_created_on',
                limit: 500,
                fields: 'short_description,category,subcategory',
            });
            if (resp.count === 0) {
                if (resp.rows_left_out)
                    throw nothingCame(resp, '');
                return { error: `No resolved records with categories found in ${table}` };
            }
            // Build category -> keyword frequency map. Both are Maps (ARC-09-C382): the keys are texts of records, and in an object a category
            // called `__proto__` left its count on every object of the server, which then refused the store.
            const categoryData = new Map();
            for (const r of resp.records) {
                const cat = r.category;
                if (!cat)
                    continue;
                const data = categoryData.get(cat) ?? { count: 0, keywords: new Map() };
                categoryData.set(cat, data);
                data.count++;
                const words = (r.short_description || '')
                    .toLowerCase()
                    .replace(/[^a-z0-9\s]/g, ' ')
                    .split(/\s+/)
                    .filter((w) => w.length > 2 && !stopWords.has(w));
                for (const w of words) {
                    data.keywords.set(w, (data.keywords.get(w) ?? 0) + 1);
                }
            }
            // Score each category by matching input keywords
            const scored = [...categoryData].map(([category, data]) => {
                let score = 0;
                for (const kw of inputKeywords) {
                    score += data.keywords.get(kw) ?? 0;
                }
                return { category, score, record_count: data.count };
            })
                .filter(c => c.score > 0)
                .sort((a, b) => b.score - a.score);
            const topCategory = scored.length > 0 ? scored[0] : null;
            return {
                table,
                input: shortDesc,
                keywords_extracted: inputKeywords.slice(0, 10),
                rows_read: pageOf(resp),
                total_resolved_analysed: resp.total ?? null,
                scanned: resp.count,
                suggested_category: topCategory ? topCategory.category : 'unknown',
                based_on: `the shared words of the newest ${resp.count} resolved record(s) with a category, counted; no trained model, and no measure of how sure it is`,
                top_categories: scored.slice(0, 5),
            };
        }
        default:
            return null;
    }
}
