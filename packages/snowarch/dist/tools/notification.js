// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Notification, Email, and Attachment tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 * Inspired by servicenow-helper's direct script deployment and snow-flow's artifact management.
 */
import { USER, refersTo } from './references.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { oneByName, onlySysId, nameOrNone } from './one-record.js';
import { word } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
import { listOf, nothingSent, queueMail } from './recipients.js';
/**
 * What became of a mail is its Type (`markdown/api-reference/rest-apis/email-api.md:225-231`). Its State only says
 * Error, Ignored, Processed or Ready (`markdown/platform-administration/r_EmailLogs.md:41`).
 */
const MAIL_TYPES = ['sent', 'send-failed', 'send-ignored', 'send-ready', 'received', 'received-ignored'];
export function notificationToolManifest() {
    return [
        // ── Email Notifications ──────────────────────────────────────────────────
        {
            name: 'snow_ntf_notifications_index',
            description: 'List email notification definitions (sysevent_email_action)',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search notifications by name' },
                    table: { type: 'string', description: 'Filter by target table (e.g. "incident")' },
                    event: { type: 'string', description: 'Filter by event trigger name' },
                    active: { type: 'boolean', description: 'Filter to active notifications only' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_notification_read',
            description: 'Get the record of an email notification by its exact name or its sys_id, with its own conditions and texts. A template that it uses is a record of its own and is not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Notification sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_notification_add',
            description: 'Create a new email notification definition (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Notification name' },
                    table: { type: 'string', description: 'Table that triggers this notification (e.g. "incident")' },
                    event: { type: 'string', description: 'Event name that fires this notification (e.g. "incident.commented")' },
                    subject: { type: 'string', description: 'Email subject line (supports ${field} variables)' },
                    message_html: { type: 'string', description: 'HTML body of the email notification' },
                    recipients: {
                        type: 'string',
                        description: 'Who receives the email (e.g. "assigned_to", "watch_list")',
                    },
                    active: { type: 'boolean', description: 'Whether to activate immediately (default true)' },
                    condition: { type: 'string', description: 'Additional filter condition script' },
                },
                required: ['name', 'table'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysevent_email_action',
        },
        {
            name: 'snow_ntf_notification_modify',
            description: 'Update an existing email notification (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Notification sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update: name, subject, message_html, active, condition, etc.',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysevent_email_action',
        },
        // ── Email Log ────────────────────────────────────────────────────────────
        {
            name: 'snow_ntf_email_logs_index',
            description: 'List the email log, newest first: what was sent, what failed and what came in, with the type, the recipients and the error of each',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: `What became of the email: ${MAIL_TYPES.join(', ')}; failed means send-failed` },
                    recipient: { type: 'string', description: 'Filter by recipient email address' },
                    subject: { type: 'string', description: 'Filter emails by subject (partial match)' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_email_log_read',
            description: 'Get the record of an email, sent or received, with all columns that this account may read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Email log sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Attachments ──────────────────────────────────────────────────────────
        {
            name: 'snow_ntf_attachments_index',
            description: 'List attachments associated with a specific record',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g. "incident")' },
                    record_sys_id: { type: 'string', description: 'sys_id of the record whose attachments to list' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: ['table', 'record_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_attachment_metadata_read',
            description: 'Get metadata (name, type, size) of a specific attachment by its sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    attachment_sys_id: { type: 'string', description: 'Attachment sys_id' },
                },
                required: ['attachment_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_attachment_remove',
            description: 'Delete an attachment from a record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    attachment_sys_id: { type: 'string', description: 'sys_id of the attachment to delete' },
                },
                required: ['attachment_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_attachment',
            recordArgument: 'attachment_sys_id',
        },
        {
            name: 'snow_ntf_attachment_upload',
            description: 'Upload a base64-encoded attachment to a ServiceNow record (requires WRITE_ENABLED=true). ' +
                'Useful for adding files, screenshots, or documents to incidents, changes, etc.',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g. "incident")' },
                    record_sys_id: { type: 'string', description: 'sys_id of the record to attach the file to' },
                    file_name: { type: 'string', description: 'File name including extension (e.g. "screenshot.png")' },
                    content_type: {
                        type: 'string',
                        description: 'MIME type (e.g. "image/png", "application/pdf", "text/plain", "application/json")',
                    },
                    content_base64: {
                        type: 'string',
                        description: 'Base64-encoded file content (use standard base64 encoding)',
                    },
                },
                required: ['table', 'record_sys_id', 'file_name', 'content_type', 'content_base64'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_attachment',
        },
        // ── Notification Templates ────────────────────────────────────────────────
        {
            name: 'snow_ntf_email_templates_index',
            description: 'List email notification templates used by notifications',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search templates by name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Subscriptions ────────────────────────────────────────────────────────
        {
            name: 'snow_ntf_notification_subscriptions_index',
            description: 'List user subscriptions to notifications (who has opted in/out)',
            inputSchema: {
                type: 'object',
                properties: {
                    user_sys_id: { type: 'string', description: 'User sys_id to list their subscriptions' },
                    notification_sys_id: { type: 'string', description: 'Filter by specific notification' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_ntf_emergency_broadcast_send',
            description: '[Write] Queue an emergency e-mail for users and for the members of groups. It goes to every active one with an address; the answer names who is not reached.',
            inputSchema: {
                type: 'object',
                properties: {
                    subject: { type: 'string', description: 'Broadcast subject' },
                    body: { type: 'string', description: 'Message body' },
                    recipients: { type: 'string', description: 'Comma-separated: the sys_ids of users and of groups, and e-mail addresses' },
                    channels: { type: 'string', description: 'Only "email", which is the default: this tool sends no sms and no push message' },
                },
                required: ['subject', 'body', 'recipients'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_email',
        },
        {
            name: 'snow_ntf_notification_schedule',
            description: notOverRestText('snow_ntf_notification_schedule'),
            inputSchema: {
                type: 'object',
                properties: {
                    notification_id: { type: 'string', description: 'Notification rule sys_id' },
                    schedule: { type: 'string', description: 'Cron expression or ISO date' },
                    active: { type: 'boolean', description: 'Whether the notification is active' },
                },
                required: ['notification_id', 'schedule'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
    ];
}
export async function dispatchNotificationAction(client, name, args) {
    switch (name) {
        // ── Email Notifications ──────────────────────────────────────────────────
        case 'snow_ntf_notifications_index': {
            const parts = [];
            if (args.active !== undefined)
                parts.push(`active=${inQuery(args.active)}`);
            if (args.table)
                parts.push(`collection=${inQuery(args.table)}`);
            if (args.event)
                parts.push(`event_name=${inQuery(args.event)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sysevent_email_action',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,collection,event_name,active,send_self,sys_updated_on',
            });
        }
        case 'snow_ntf_notification_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'sysevent_email_action', what: 'notification', by: ['name'], apart: ['collection', 'active'] });
        }
        case 'snow_ntf_notification_add': {
            requireWrite();
            if (!args.name || !args.table)
                throw new ServiceNowError('name and table are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                collection: args.table,
                active: args.active !== false,
            };
            if (args.event)
                data.event_name = args.event;
            if (args.subject)
                data.subject = args.subject;
            if (args.message_html)
                data.message_html = args.message_html;
            if (args.recipients)
                data.recipient_fields = args.recipients;
            if (args.condition)
                data.condition = args.condition;
            const result = await client.createRecord('sysevent_email_action', data);
            return { ...result, summary: `Created notification "${args.name}" for table "${args.table}"` };
        }
        case 'snow_ntf_notification_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('sysevent_email_action', args.sys_id, args.fields);
            return { ...result, summary: `Updated notification ${args.sys_id}` };
        }
        // ── Email Log ────────────────────────────────────────────────────────────
        case 'snow_ntf_email_logs_index': {
            const parts = [];
            if (args.state) {
                const type = word(args.state) === 'failed' ? 'send-failed' : MAIL_TYPES.find((t) => word(t) === word(args.state));
                if (!type) {
                    throw new ServiceNowError(`No email has the state "${args.state}": use ${MAIL_TYPES.join(', ')}. Nothing was read.`, 'INVALID_REQUEST');
                }
                parts.push(`type=${inQuery(type)}`);
            }
            if (args.recipient)
                parts.push(`recipientsCONTAINS${inQuery(args.recipient)}`);
            if (args.subject)
                parts.push(`subjectCONTAINS${inQuery(args.subject)}`);
            return await client.queryRecords({
                table: 'sys_email',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                orderBy: '-sys_created_on',
                fields: 'sys_id,type,state,subject,recipients,sys_created_on,error_string',
            });
        }
        case 'snow_ntf_email_log_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sys_email', args.sys_id);
        }
        // ── Attachments ──────────────────────────────────────────────────────────
        case 'snow_ntf_attachments_index': {
            if (!args.table || !args.record_sys_id) {
                throw new ServiceNowError('table and record_sys_id are required', 'INVALID_REQUEST');
            }
            return await client.queryRecords({
                table: 'sys_attachment',
                query: `table_name=${inQuery(args.table)}^table_sys_id=${onlySysId(args.record_sys_id, 'record_sys_id')}`,
                limit: args.limit ?? 25,
                fields: 'sys_id,file_name,content_type,size_bytes,table_name,table_sys_id,sys_created_on',
            });
        }
        case 'snow_ntf_attachment_metadata_read': {
            if (!args.attachment_sys_id)
                throw new ServiceNowError('attachment_sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sys_attachment', args.attachment_sys_id);
        }
        case 'snow_ntf_attachment_remove': {
            requireWrite();
            if (!args.attachment_sys_id)
                throw new ServiceNowError('attachment_sys_id is required', 'INVALID_REQUEST');
            await client.deleteRecord('sys_attachment', args.attachment_sys_id);
            return { success: true, summary: `Deleted attachment ${args.attachment_sys_id}` };
        }
        case 'snow_ntf_attachment_upload': {
            requireWrite();
            if (args.record_sys_id)
                onlySysId(args.record_sys_id, 'record_sys_id', 'Nothing was sent.');
            if (!args.table || !args.record_sys_id || !args.file_name || !args.content_type || !args.content_base64) {
                throw new ServiceNowError('table, record_sys_id, file_name, content_type, and content_base64 are required', 'INVALID_REQUEST');
            }
            const result = await client.uploadAttachment(args.table, args.record_sys_id, args.file_name, args.content_type, args.content_base64);
            return {
                ...result,
                summary: `Uploaded attachment "${result.file_name ?? args.file_name}" to ${args.table}:${args.record_sys_id}`,
            };
        }
        // ── Templates ────────────────────────────────────────────────────────────
        case 'snow_ntf_email_templates_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sysevent_email_template',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,message_html,subject,sys_updated_on',
            });
        }
        // ── Subscriptions ────────────────────────────────────────────────────────
        case 'snow_ntf_notification_subscriptions_index': {
            const parts = [];
            if (args.user_sys_id)
                parts.push(refersTo('user', args.user_sys_id, USER));
            if (args.notification_sys_id)
                parts.push(`notification=${onlySysId(args.notification_sys_id, 'notification_sys_id')}`);
            const resp = await client.queryRecords({
                table: 'sys_notif_subscription',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,user,notification,receive_emails,sys_updated_on',
            });
            await nameOrNone(client, resp, args.user_sys_id, USER);
            return resp;
        }
        case 'snow_ntf_emergency_broadcast_send': {
            requireWrite();
            if (!args.subject || !args.body || !args.recipients)
                throw new ServiceNowError('subject, body, and recipients are required', 'INVALID_REQUEST');
            const others = listOf(args.channels).filter((channel) => channel.toLowerCase() !== 'email');
            if (others.length)
                throw nothingSent(`This tool can send e-mail only, not ${others.join(' or ')}.`);
            return await queueMail(client, listOf(args.recipients), { type: 'send-ready', subject: args.subject, body_text: args.body, importance: 'high' });
        }
        case 'snow_ntf_notification_schedule': {
            requireWrite();
            throw notOverRest('snow_ntf_notification_schedule');
        }
        default:
            return null;
    }
}
