import type { DbExecutor } from '@bms/database';

/**
 * Base for module repositories: bound to one executor (the request's db or an
 * open transaction) and one organization, so every query it owns is
 * tenant-scoped by construction. Services keep business rules; repositories
 * own SQL. Child rows (lines, receipts…) are only reached through a parent the
 * repository has already loaded for this organization.
 */
export abstract class TenantRepository {
  constructor(
    protected readonly db: DbExecutor,
    protected readonly organizationId: string,
  ) {}
}

/** Escape a user search term for ILIKE. */
export { likePattern } from './response';
