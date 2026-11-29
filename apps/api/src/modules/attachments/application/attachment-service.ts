import type { DbExecutor } from '@bms/database';
import type { FeatureCode, PermissionCode } from '@bms/contracts';
import { AppError, BusinessRuleError, FeatureLockedError, ForbiddenError, NotFoundError, ValidationError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, type ServiceScope } from '../../../shared/context';
import type { FileStorage } from '../../../shared/storage';
import { AttachmentRepository, type AttachableTable } from '../infrastructure/attachment-repository';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/heic': 'heic', 'text/csv': 'csv',
};

/**
 * Which documents accept attachments, who may read/write them, and while the
 * document is in which states files may still be removed (approved/posted
 * documents keep their supporting evidence).
 */
const ENTITIES: Record<string, { feature: FeatureCode; read: PermissionCode; write: PermissionCode; table: AttachableTable; removable: (row: { status: string }) => boolean }> = {
  expense: { feature: 'finance.expenses', read: 'expenses.view', write: 'expenses.manage', table: 'expenses', removable: (r) => ['draft', 'pending_approval', 'rejected'].includes(r.status) },
  purchase: { feature: 'finance.purchasing', read: 'purchases.view', write: 'purchases.manage', table: 'purchases', removable: (r) => r.status === 'draft' },
  journal_entry: { feature: 'finance.ledger', read: 'accounts.view', write: 'journals.manage', table: 'journalEntries', removable: () => false },
};
export const ATTACHMENT_ENTITY_TYPES = Object.keys(ENTITIES) as [string, ...string[]];

export class AttachmentService {
  constructor(
    private readonly scope: ServiceScope,
    private readonly storage: FileStorage | null,
  ) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new AttachmentRepository(db, this.orgId);
  }
  private get store() {
    if (!this.storage) throw new AppError('INTERNAL_ERROR', 'File storage is not configured (R2 binding FILES)', 503);
    return this.storage;
  }

  /** Verify access to the parent document and return its rule + row. */
  private async entity(db: DbExecutor, entityType: string, entityId: string, mode: 'read' | 'write') {
    const rule = ENTITIES[entityType];
    if (!rule) throw new ValidationError(`Attachments are not supported for ${entityType}`);
    const access = this.scope.tenant.entitlements.features[rule.feature] ?? 'none';
    if (access === 'none' || (mode === 'write' && access !== 'full')) throw new FeatureLockedError(rule.feature, access === 'read_only');
    if (!can(this.scope.tenant, mode === 'read' ? rule.read : rule.write)) throw new ForbiddenError();
    const row = await this.repo(db).documentStatus(rule.table, entityId);
    if (!row) throw new NotFoundError('Document');
    return { rule, row };
  }

  async list(entityType: string, entityId: string) {
    await this.entity(this.scope.db, entityType, entityId, 'read');
    return this.repo()
      .list(entityType, entityId)
      .then((rows) => rows.map((r) => ({ ...r.a, storageKey: undefined, uploadedByName: r.uploadedByName })));
  }

  async upload(entityType: string, entityId: string, file: File) {
    await this.entity(this.scope.db, entityType, entityId, 'write');
    if (!ALLOWED_TYPES[file.type]) throw new ValidationError('Upload a PDF, image (PNG, JPEG, WebP, HEIC) or CSV file');
    if (file.size === 0) throw new ValidationError('The file is empty');
    if (file.size > MAX_ATTACHMENT_BYTES) throw new ValidationError('Files must be 10 MB or smaller');
    const name = file.name.replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(-120) || `file.${ALLOWED_TYPES[file.type]}`;
    const id = crypto.randomUUID();
    const key = `${this.orgId}/${entityType}/${entityId}/${id}`;
    await this.store.put(key, await file.arrayBuffer(), file.type);
    try {
      return await this.scope.db.transaction(async (tx) => {
        const row = await this.repo(tx).insert({ id, entityType, entityId, fileName: name, contentType: file.type, sizeBytes: file.size, storageKey: key, uploadedBy: this.scope.tenant.userId });
        await audit(tx, this.scope, { action: 'attachment.uploaded', entityType, entityId, summary: `Attached "${name}" (${Math.ceil(file.size / 1024)} KB)` });
        return { ...row, storageKey: undefined };
      });
    } catch (err) {
      await this.store.delete(key); // never leave orphaned objects
      throw err;
    }
  }

  async download(id: string) {
    const a = await this.repo().find(id);
    if (!a) throw new NotFoundError('Attachment');
    await this.entity(this.scope.db, a.entityType, a.entityId, 'read');
    const obj = await this.store.get(a.storageKey);
    if (!obj) throw new NotFoundError('Attachment file');
    return { attachment: a, object: obj };
  }

  async remove(id: string) {
    const a = await this.repo().find(id);
    if (!a) throw new NotFoundError('Attachment');
    const { rule, row } = await this.entity(this.scope.db, a.entityType, a.entityId, 'write');
    if (!rule.removable(row)) throw new BusinessRuleError('Supporting documents of approved or posted records are retained and cannot be removed');
    await this.scope.db.transaction(async (tx) => {
      await this.repo(tx).delete(id);
      await audit(tx, this.scope, { action: 'attachment.removed', entityType: a.entityType, entityId: a.entityId, summary: `Removed attachment "${a.fileName}"` });
    });
    await this.store.delete(a.storageKey);
  }
}
