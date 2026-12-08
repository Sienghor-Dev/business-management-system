import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@bms/shared';
import { setupTestApp, type TestContext } from '../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const account = (accounts: any[], code: string) => accounts.find((a) => a.code === code).id;

describe('AUD-GL period lock', () => {
  it('after closing the books-start month, entries dated BEFORE it (no period row yet) must be rejected', async () => {
    const owner = await ctx.registerBusiness();
    await owner.post('/subscription/trials', { planCode: 'business' });
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const asOf = addDays(`${today().slice(0, 7)}-01`, -1);
    await owner.put('/finance/opening-balances', { asOfDate: asOf, lines: [{ accountId: account(accounts, '1110'), debit: '1000000' }, { accountId: account(accounts, '3100'), credit: '1000000' }], inventory: [] });
    expect((await owner.post('/finance/opening-balances/post', {})).status).toBe(200);
    const prev = (await owner.get('/finance/periods')).body.data.find((x: any) => x.endDate === asOf);
    expect((await owner.post(`/finance/periods/${prev.id}/close`, { acknowledgeWarnings: true })).status).toBe(200);

    // Sanity: the closed month is protected.
    expect((await owner.post('/finance/journals', { entryDate: asOf, description: 'x', lines: [{ accountId: account(accounts, '6800'), debit: '1' }, { accountId: account(accounts, '1110'), credit: '1' }] })).status).toBe(422);

    // Two years earlier: before the books start, no period row exists.
    const longAgo = `${Number(asOf.slice(0, 4)) - 2}-06-15`;
    const res = await owner.post('/finance/journals', { entryDate: longAgo, description: 'Backdated expense', lines: [{ accountId: account(accounts, '6800'), debit: '500000' }, { accountId: account(accounts, '1110'), credit: '500000' }] });
    // Expected: rejected — it changes cash before the opening balance and every closed period after it.
    expect(res.status, JSON.stringify(res.body)).toBe(422);
  });
});
