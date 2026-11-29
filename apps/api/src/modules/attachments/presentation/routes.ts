import { Hono } from 'hono';
import { z } from 'zod';
import { uuid } from '@bms/contracts';
import { ValidationError } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { ATTACHMENT_ENTITY_TYPES, AttachmentService, MAX_ATTACHMENT_BYTES } from '../application/attachment-service';

type C = Parameters<typeof scopeOf>[0];
const svc = (c: C) => new AttachmentService(scopeOf(c), c.get('storage'));
const ref = z.object({ entityType: z.enum(ATTACHMENT_ENTITY_TYPES), entityId: uuid });
// Coarse guard; the service enforces the specific document's permission and entitlement.
const anyFinanceRead = requires('expenses.view', 'purchases.view', 'accounts.view');
const anyFinanceWrite = requires('expenses.manage', 'purchases.manage', 'journals.manage');

export const attachmentRoutes = new Hono<AppEnv>()
  .get('/attachments', anyFinanceRead, validate('query', ref), async (c) => {
    const q = c.req.valid('query');
    return ok(c, await svc(c).list(q.entityType, q.entityId));
  })
  .post('/attachments', anyFinanceWrite, validate('query', ref), async (c) => {
    const len = Number(c.req.header('content-length') ?? 0);
    if (len > MAX_ATTACHMENT_BYTES + 64 * 1024) throw new ValidationError('Files must be 10 MB or smaller');
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) throw new ValidationError('Send the file as multipart form field "file"');
    const q = c.req.valid('query');
    return created(c, await svc(c).upload(q.entityType, q.entityId, file));
  })
  .get('/attachments/:id/download', anyFinanceRead, validate('param', z.object({ id: uuid })), async (c) => {
    const { attachment, object } = await svc(c).download(c.req.valid('param').id);
    const inline = attachment.contentType === 'application/pdf' || attachment.contentType.startsWith('image/');
    c.header('Content-Type', object.contentType);
    c.header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
    // User-supplied content: never let it run script in our origin.
    c.header('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    c.header('Cache-Control', 'private, max-age=300');
    return c.body(object.body as ArrayBuffer);
  })
  .delete('/attachments/:id', anyFinanceWrite, validate('param', z.object({ id: uuid })), async (c) => {
    await svc(c).remove(c.req.valid('param').id);
    return ok(c, { deleted: true });
  });
