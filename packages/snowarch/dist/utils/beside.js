import { ServiceNowError } from './errors.js';
/** A count that stands beside a record: null where this account cannot count, so that the record is shown all the same. A refused sign-in ends the call. */
export async function countBeside(client, table, query) {
    try {
        return await client.countRecords(table, query);
    }
    catch (e) {
        if (!(e instanceof ServiceNowError) || e.code === 'AUTHENTICATION_FAILED')
            throw e;
        return null;
    }
}
