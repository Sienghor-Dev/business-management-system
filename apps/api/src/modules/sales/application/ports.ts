import type { TelegramApi } from '../../../shared/telegram';
import type { DbExecutor } from '@bms/database';
import type { ServiceScope } from '../../../shared/context';

/** Tax resolution for sales — implemented by the Tax module, used only when entitled. */
export interface SaleTaxResolver {
  resolve(
    tx: DbExecutor,
    scope: ServiceScope,
    products: { id: string; taxCodeId: string | null }[],
    date: string,
  ): Promise<{ pricesIncludeTax: boolean; byProduct: Map<string, { taxCodeId: string | null; rate: string }> }>;
}

let taxResolver: SaleTaxResolver | null = null;
export const registerSaleTaxResolver = (r: SaleTaxResolver) => {
  taxResolver = r;
};
export const getSaleTaxResolver = () => taxResolver;

/** Open cash register session lookup — implemented by Finance cash closing. */
export interface CashSessionLocator {
  openSessionFor(tx: DbExecutor, scope: ServiceScope): Promise<string | null>;
  /** The cashier's session open at `at`: still open, or since closed. */
  sessionAt(tx: DbExecutor, scope: ServiceScope, at: Date): Promise<{ id: string; open: boolean } | null>;
}
let sessionLocator: CashSessionLocator | null = null;
export const registerCashSessionLocator = (l: CashSessionLocator) => {
  sessionLocator = l;
};
export const getCashSessionLocator = () => sessionLocator;

/** Loyalty points — implemented by CRM. `rules` is null when the business has no active programme. */
export interface LoyaltyProgram {
  rules(tx: DbExecutor, scope: ServiceScope): Promise<{ spendPerPoint: string; pointValue: string; minRedeemPoints: number } | null>;
  /** The customer's points; `lock` holds the customer row until the sale's transaction ends. */
  balance(tx: DbExecutor, scope: ServiceScope, customerId: string, opts: { lock: boolean }): Promise<number | null>;
}
/** Customers — implemented by CRM: one added on a till while offline, created when its sale arrives. */
export interface CustomerDirectory {
  /**
   * The customer for an offline-added one: the existing customer with that id, else the one who already has
   * the phone number, else a new customer under that id.
   */
  ensure(tx: DbExecutor, scope: ServiceScope, c: { id: string; name: string; phone: string | null }): Promise<{ id: string; name: string; created: boolean }>;
}
let customers: CustomerDirectory | null = null;
export const registerCustomerDirectory = (d: CustomerDirectory) => {
  customers = d;
};
export const getCustomerDirectory = () => customers;

/** Messages to customers — implemented by CRM (Telegram). */
export interface CustomerMessenger {
  sendTo(scope: ServiceScope, deps: { telegram: TelegramApi; serverSecret: string; appUrl: string }, customerId: string, text: string, label: string): Promise<{ sent: boolean }>;
}
let messenger: CustomerMessenger | null = null;
export const registerCustomerMessenger = (m: CustomerMessenger) => {
  messenger = m;
};
export const getCustomerMessenger = () => messenger;

let loyalty: LoyaltyProgram | null = null;
export const registerLoyaltyProgram = (p: LoyaltyProgram) => {
  loyalty = p;
};
export const getLoyaltyProgram = () => loyalty;
