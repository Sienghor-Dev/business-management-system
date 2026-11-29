import { sql } from 'drizzle-orm';
import type { DbExecutor } from '@bms/database';

export const DOCUMENT_PREFIXES = {
  sale: 'SAL',
  refund: 'RFD',
  stock_operation: 'STK',
  stock_count: 'CNT',
  stock_transfer: 'TRF',
  journal: 'JE',
  purchase: 'PUR',
  purchase_receipt: 'GRN',
  purchase_return: 'PRT',
  expense: 'EXP',
  bill_payment: 'PAY',
  customer_payment: 'RCP',
  cash_transaction: 'CSH',
  cash_session: 'REG',
  payroll_run: 'PR',
  payslip: 'PS',
} as const;
export type DocumentType = keyof typeof DOCUMENT_PREFIXES;

/**
 * Next gap-free document number for the organization. The sequence row stays
 * locked until the surrounding transaction commits, so numbers are never
 * reused and a rolled-back transaction does not consume a number.
 */
export async function nextDocumentNumber(executor: DbExecutor, organizationId: string, docType: DocumentType): Promise<string> {
  const prefix = DOCUMENT_PREFIXES[docType];
  const result = await executor.execute<{ value: string | number; prefix: string; padding: number }>(sql`
    INSERT INTO document_sequences (organization_id, doc_type, prefix, next_value, padding)
    VALUES (${organizationId}, ${docType}, ${prefix}, 2, 6)
    ON CONFLICT (organization_id, doc_type)
    DO UPDATE SET next_value = document_sequences.next_value + 1
    RETURNING next_value - 1 AS value, prefix, padding
  `);
  const row = rowsOf<{ value: string | number; prefix: string; padding: number }>(result)[0]!;
  return `${row.prefix}-${String(row.value).padStart(row.padding, '0')}`;
}

/** postgres-js returns an array; PGlite returns { rows }. */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  return ((result as { rows?: T[] }).rows ?? []) as T[];
}
