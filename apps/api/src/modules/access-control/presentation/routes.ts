import { Hono } from 'hono';
import { z } from 'zod';
import { createUserSchema, PERMISSIONS, resetPasswordSchema, roleSchema, updateMemberSchema, uuid } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { MemberService, RoleService } from '../application/member-service';

const idParam = z.object({ id: uuid });
const members = (c: Parameters<typeof scopeOf>[0]) => new MemberService(scopeOf(c), c.get('auth'), c.get('email'), c.env.APP_URL);
const roles = (c: Parameters<typeof scopeOf>[0]) => new RoleService(scopeOf(c));

export const accessControlRoutes = new Hono<AppEnv>()
  .get('/permissions', requires('roles.manage', 'users.view'), (c) => ok(c, PERMISSIONS))
  .get('/users', requires('users.view', 'users.manage'), async (c) => ok(c, await members(c).list()))
  .post('/users', requires('users.manage'), validate('json', createUserSchema), async (c) => created(c, await members(c).create(c.req.valid('json'))))
  .patch('/users/:id', requires('users.manage'), validate('param', idParam), validate('json', updateMemberSchema), async (c) =>
    ok(c, await members(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/users/:id/deactivate', requires('users.manage'), validate('param', idParam), async (c) => ok(c, await members(c).setStatus(c.req.valid('param').id, 'inactive')))
  .post('/users/:id/activate', requires('users.manage'), validate('param', idParam), async (c) => ok(c, await members(c).setStatus(c.req.valid('param').id, 'active')))
  .post('/users/:id/reset-password', requires('users.manage'), validate('param', idParam), validate('json', resetPasswordSchema), async (c) =>
    ok(c, await members(c).resetPassword(c.req.valid('param').id, c.req.valid('json').temporaryPassword)),
  )
  .get('/users/:id/activity', requires('users.view', 'audit.view'), validate('param', idParam), async (c) => ok(c, await members(c).activity(c.req.valid('param').id)))
  .get('/roles', requires('users.view', 'roles.manage'), async (c) => ok(c, await roles(c).list()))
  .post('/roles', requires('roles.manage'), validate('json', roleSchema), async (c) => created(c, await roles(c).create(c.req.valid('json'))))
  .put('/roles/:id', requires('roles.manage'), validate('param', idParam), validate('json', roleSchema), async (c) =>
    ok(c, await roles(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/roles/:id', requires('roles.manage'), validate('param', idParam), async (c) => {
    await roles(c).remove(c.req.valid('param').id);
    return ok(c, { deleted: true });
  });
