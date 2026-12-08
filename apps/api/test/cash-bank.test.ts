import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let owner: Client;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
beforeAll(async () => {
  ctx = await setupTestApp();
  owner = await ctx.registerBusiness({ businessName: 'Deposit Co' });
  await owner.post('/subscription/trials', { planCode: 'business' });
});
afterAll(async () => ctx.close());

describe('cash and bank: deposits and withdrawals', () => {
  it('deposits cash into the bank and withdraws it back, moving both balances', async () => {
    const accounts = (await owner.get('/finance/accounts')).body.data;
    const equity = accounts.find((a: any) => a.code === '3100').id;
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    const bank = (await owner.post('/finance/cash-accounts', { name: 'ABA Business', accountKind: 'bank', currency: 'KHR', active: true })).body.data;
    await owner.post('/finance/cash-transactions', { transactionType: 'receipt', cashAccountId: cash.id, counterAccountId: equity, transactionDate: today(), amount: '1000000', description: 'Owner capital' });

    const dep = await owner.post('/finance/cash-transactions', { transactionType: 'deposit', cashAccountId: cash.id, counterCashAccountId: bank.id, transactionDate: today(), amount: '600000', description: 'Banked takings' });
    expect(dep.status).toBe(201);
    expect(dep.body.data.transactionType).toBe('deposit');
    const wd = await owner.post('/finance/cash-transactions', { transactionType: 'withdrawal', cashAccountId: bank.id, counterCashAccountId: cash.id, transactionDate: today(), amount: '100000', description: 'Change float' });
    expect(wd.status).toBe(201);

    const balances = (await owner.get('/finance/cash-accounts')).body.data;
    expect(Number(balances.find((a: any) => a.id === cash.id).balanceBase)).toBe(500000);
    expect(Number(balances.find((a: any) => a.id === bank.id).balanceBase)).toBe(500000);
    expect((await owner.get('/finance/trial-balance')).body.data.balanced).toBe(true);
  });

  it('rejects deposits and withdrawals in the wrong direction', async () => {
    const accts = (await owner.get('/finance/cash-accounts')).body.data;
    const cash = accts.find((a: any) => a.accountKind === 'cash');
    const bank = accts.find((a: any) => a.accountKind === 'bank');
    const wrongDeposit = await owner.post('/finance/cash-transactions', { transactionType: 'deposit', cashAccountId: bank.id, counterCashAccountId: cash.id, transactionDate: today(), amount: '1', description: 'x' });
    expect(wrongDeposit.status).toBe(422);
    expect(wrongDeposit.body.error.message).toMatch(/from a cash account to a bank account/);
    const wrongWithdrawal = await owner.post('/finance/cash-transactions', { transactionType: 'withdrawal', cashAccountId: cash.id, counterCashAccountId: bank.id, transactionDate: today(), amount: '1', description: 'x' });
    expect(wrongWithdrawal.status).toBe(422);
  });
});
