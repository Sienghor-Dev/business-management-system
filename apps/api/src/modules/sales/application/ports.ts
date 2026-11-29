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
}
let sessionLocator: CashSessionLocator | null = null;
export const registerCashSessionLocator = (l: CashSessionLocator) => {
  sessionLocator = l;
};
export const getCashSessionLocator = () => sessionLocator;
