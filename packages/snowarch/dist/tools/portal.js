import { ServiceNowError } from '../utils/errors.js';
import { requireScripting, requireWrite } from '../utils/permissions.js';
import { oneByName, onlySysId } from './one-record.js';
import { inQuery } from '../utils/query-value.js';
import { textOf } from '../utils/record-values.js';
import { pageOf } from '../utils/list-page.js';
export function portalToolManifest() {
    return [
        // ── Service Portal ──────────────────────────────────────────────────────
        {
            name: 'snow_portal_portals_index',
            description: 'List all Service Portal configurations available in the instance',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search portals by title or url_suffix' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_portal_add',
            description: 'Create a new Service Portal configuration (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Human-readable portal title' },
                    url_suffix: {
                        type: 'string',
                        description: 'URL path segment for the portal (e.g. "myportal" → /myportal)',
                    },
                    default_homepage: {
                        type: 'string',
                        description: 'sys_id of the default homepage sp_page record',
                    },
                    theme: { type: 'string', description: 'sys_id of the sp_theme to apply' },
                    logo: { type: 'string', description: 'sys_id of the logo attachment record' },
                    description: { type: 'string', description: 'Short description of the portal' },
                },
                required: ['title', 'url_suffix'],
            },
            gate: 'write',
            mutates: true,
            table: 'sp_portal',
        },
        {
            name: 'snow_portal_portal_page_add',
            description: 'Create a new page inside a Service Portal (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Page title' },
                    id: { type: 'string', description: 'Unique page ID used in the URL (e.g. "my-page")' },
                    portal_sys_id: { type: 'string', description: 'sys_id of the parent Service Portal' },
                    description: { type: 'string', description: 'Brief description of the page purpose' },
                },
                required: ['title', 'id', 'portal_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sp_page',
        },
        {
            name: 'snow_portal_portal_read',
            description: 'Get full configuration details of a Service Portal by sys_id or URL suffix',
            inputSchema: {
                type: 'object',
                properties: {
                    id: { type: 'string', description: 'Portal sys_id or url_suffix (e.g. "sp", "itsm")' },
                },
                required: ['id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_portal_pages_index',
            description: 'List the pages that a portal record names (home page, login page and the like). A page belongs to no single portal: every portal can show every page',
            inputSchema: {
                type: 'object',
                properties: {
                    portal_sys_id: { type: 'string', description: 'sys_id of the parent portal' },
                    query: { type: 'string', description: 'Filter pages by title or id' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: ['portal_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_portal_page_read',
            description: 'Get the record of a Service Portal page. Its containers, rows and widgets are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Page sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Widgets ──────────────────────────────────────────────────────────────
        {
            name: 'snow_portal_portal_widgets_index',
            description: 'List Service Portal widgets with optional search by name or category',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search widgets by name or description' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_portal_widget_read',
            description: 'Get full source code (HTML, CSS, client/server scripts) of a Service Portal widget',
            inputSchema: {
                type: 'object',
                properties: {
                    id_or_sysid: { type: 'string', description: 'Widget sys_id or id field (e.g. "widget-cool-clock")' },
                },
                required: ['id_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_portal_widget_add',
            description: 'Create a new Service Portal widget with template, CSS, and scripts (requires SCRIPTING_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Human-readable widget name' },
                    id: { type: 'string', description: 'Unique widget ID/handle (e.g. "my-custom-widget")' },
                    template: { type: 'string', description: 'Angular HTML template' },
                    css: { type: 'string', description: 'SCSS/CSS styles' },
                    client_script: { type: 'string', description: 'Client-side controller JavaScript' },
                    server_script: { type: 'string', description: 'Server-side script (GlideRecord calls)' },
                    option_schema: { type: 'string', description: 'JSON array defining widget options' },
                    demo_data: { type: 'string', description: 'JSON object with demo data for preview' },
                },
                required: ['name', 'id'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sp_widget',
        },
        {
            name: 'snow_portal_portal_widget_modify',
            description: 'Update an existing Service Portal widget\'s source code (requires SCRIPTING_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Widget sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update: template, css, client_script, server_script, name, etc.',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sp_widget',
        },
        {
            name: 'snow_portal_widget_instances_index',
            description: 'List instances of a specific widget placed on portal pages',
            inputSchema: {
                type: 'object',
                properties: {
                    widget_sys_id: { type: 'string', description: 'Widget sys_id to find instances of' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: ['widget_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── UI Builder (Next Experience) ────────────────────────────────────────
        {
            name: 'snow_portal_ux_apps_index',
            description: 'List Next Experience (UI Builder) applications',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search apps by name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_ux_app_read',
            description: 'Get configuration details of a Next Experience application',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'App sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_portal_ux_pages_index',
            description: 'List pages within a Next Experience (UI Builder) application',
            inputSchema: {
                type: 'object',
                properties: {
                    app_sys_id: { type: 'string', description: 'Parent UX app sys_id' },
                    query: { type: 'string', description: 'Filter pages by name' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: ['app_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Themes & Branding ───────────────────────────────────────────────────
        {
            name: 'snow_portal_portal_themes_index',
            description: 'List Service Portal themes (color palettes, CSS variables)',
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
        {
            name: 'snow_portal_portal_theme_read',
            description: 'Get the record of a Service Portal theme with all columns that this account may read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Theme sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
export async function dispatchPortalAction(client, name, args) {
    switch (name) {
        // ── Service Portal ──────────────────────────────────────────────────────
        case 'snow_portal_portal_add': {
            requireWrite();
            if (args.default_homepage)
                onlySysId(args.default_homepage, 'default_homepage', 'Nothing was sent.');
            if (args.theme)
                onlySysId(args.theme, 'theme', 'Nothing was sent.');
            if (args.logo)
                onlySysId(args.logo, 'logo', 'Nothing was sent.');
            if (!args.title || !args.url_suffix)
                throw new ServiceNowError('title and url_suffix are required', 'INVALID_REQUEST');
            const data = {
                title: args.title,
                url_suffix: args.url_suffix,
            };
            if (args.default_homepage)
                data.default_homepage = args.default_homepage;
            if (args.theme)
                data.theme = args.theme;
            if (args.logo)
                data.logo = args.logo;
            if (args.description)
                data.description = args.description;
            const result = await client.createRecord('sp_portal', data);
            return { ...result, summary: `Created portal "${args.title}" at /${args.url_suffix}` };
        }
        case 'snow_portal_portal_page_add': {
            requireWrite();
            if (args.portal_sys_id)
                onlySysId(args.portal_sys_id, 'portal_sys_id', 'Nothing was sent.');
            if (!args.title || !args.id || !args.portal_sys_id)
                throw new ServiceNowError('title, id, and portal_sys_id are required', 'INVALID_REQUEST');
            const data = {
                title: args.title,
                id: args.id,
                sp_portal: args.portal_sys_id,
            };
            if (args.description)
                data.description = args.description;
            const result = await client.createRecord('sp_page', data);
            return { ...result, summary: `Created portal page "${args.title}" (id: ${args.id})` };
        }
        case 'snow_portal_portals_index': {
            const parts = [];
            if (args.query)
                parts.push(`titleCONTAINS${inQuery(args.query)}^ORurl_suffixCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sp_portal',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,title,url_suffix,default_homepage,theme,sys_updated_on',
            });
        }
        case 'snow_portal_portal_read': {
            if (!args.id)
                throw new ServiceNowError('id is required', 'INVALID_REQUEST');
            return await oneByName(client, args.id, { table: 'sp_portal', what: 'portal', by: ['url_suffix', 'title'], apart: [] });
        }
        case 'snow_portal_portal_pages_index': {
            if (!args.portal_sys_id)
                throw new ServiceNowError('portal_sys_id is required', 'INVALID_REQUEST');
            // "Pages can be referenced in more than one portal" (`markdown/platform-user-interface/service-portal/c_Pages.md:19-20`), so the portal is asked, and not the page.
            const portal = await client.getRecord('sp_portal', args.portal_sys_id);
            const named = Object.entries(portal).filter(([, v]) => /\/sp_page\//.test(String(v?.link ?? ''))).map(([role, v]) => ({ role, id: textOf(v) }));
            const words = args.query ? `^titleLIKE${inQuery(args.query)}^ORidLIKE${inQuery(args.query)}` : '';
            const resp = named.length === 0 ? undefined : await client.queryRecords({
                table: 'sp_page', query: `sys_idIN${named.map(({ id }) => id).join(',')}${words}`, limit: args.limit ?? 50, fields: 'sys_id,title,id,sys_updated_on',
            });
            const pages = (resp?.records ?? []).map((page) => ({ ...page, named_as: named.filter(({ id }) => id === textOf(page.sys_id)).map(({ role }) => role) }));
            return { portal: textOf(portal.title) || args.portal_sys_id, note: 'These are the pages that the portal record names. A page belongs to no single portal; for all pages use snow_core_records_query on sp_page.',
                ...(resp ? pageOf(resp) : { count: 0, total: 0 }), pages };
        }
        case 'snow_portal_portal_page_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sp_page', args.sys_id);
        }
        // ── Widgets ──────────────────────────────────────────────────────────────
        case 'snow_portal_portal_widgets_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sp_widget',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 50,
                fields: 'sys_id,name,id,description,category,sys_updated_on',
            });
        }
        case 'snow_portal_portal_widget_read': {
            if (!args.id_or_sysid)
                throw new ServiceNowError('id_or_sysid is required', 'INVALID_REQUEST');
            return await oneByName(client, args.id_or_sysid, { table: 'sp_widget', what: 'widget', by: ['id', 'name'], apart: ['sys_scope'] });
        }
        case 'snow_portal_portal_widget_add': {
            requireScripting();
            if (!args.name || !args.id)
                throw new ServiceNowError('name and id are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                id: args.id,
                template: args.template || '',
                css: args.css || '',
                client_script: args.client_script || '',
                script: args.server_script || '',
            };
            if (args.option_schema)
                data.option_schema = args.option_schema;
            if (args.demo_data)
                data.demo_data = args.demo_data;
            const result = await client.createRecord('sp_widget', data);
            return { ...result, summary: `Created widget "${args.name}" with id "${args.id}"` };
        }
        case 'snow_portal_portal_widget_modify': {
            requireScripting();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            // Map friendly field name
            if (args.fields.server_script !== undefined) {
                args.fields.script = args.fields.server_script;
                delete args.fields.server_script;
            }
            const result = await client.updateRecord('sp_widget', args.sys_id, args.fields);
            return { ...result, summary: `Updated widget ${args.sys_id}` };
        }
        case 'snow_portal_widget_instances_index': {
            if (!args.widget_sys_id)
                throw new ServiceNowError('widget_sys_id is required', 'INVALID_REQUEST');
            return await client.queryRecords({
                table: 'sp_instance',
                query: `sp_widget=${onlySysId(args.widget_sys_id, 'widget_sys_id')}`,
                limit: args.limit ?? 25,
                fields: 'sys_id,sp_widget,sp_container,sp_page,sys_updated_on',
            });
        }
        // ── UI Builder ──────────────────────────────────────────────────────────
        case 'snow_portal_ux_apps_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_ux_app_config',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,sys_scope,sys_updated_on',
            });
        }
        case 'snow_portal_ux_app_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'sys_ux_app_config', what: 'UX app', by: ['name'], apart: ['sys_scope'] });
        }
        case 'snow_portal_ux_pages_index': {
            if (!args.app_sys_id)
                throw new ServiceNowError('app_sys_id is required', 'INVALID_REQUEST');
            const parts = [`ux_app_config=${onlySysId(args.app_sys_id, 'app_sys_id')}`];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_ux_page',
                query: parts.join('^'),
                limit: args.limit ?? 50,
                fields: 'sys_id,name,ux_app_config,sys_updated_on',
            });
        }
        // ── Themes ──────────────────────────────────────────────────────────────
        case 'snow_portal_portal_themes_index': {
            return await client.queryRecords({
                table: 'sp_theme',
                limit: args.limit ?? 25,
                fields: 'sys_id,name,css_variables,sys_updated_on',
            });
        }
        case 'snow_portal_portal_theme_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sp_theme', args.sys_id);
        }
        default:
            return null;
    }
}
