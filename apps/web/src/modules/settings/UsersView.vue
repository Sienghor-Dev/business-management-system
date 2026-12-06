<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { KeyRound, Lock, MoreHorizontal, Plus, ShieldCheck, UserCheck, UserX, History, Pencil, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiAvatar, UiButton, UiCard, UiCheckbox, UiDataTable, UiDrawer, UiDropdown, UiFormField, UiPageHeader, UiPermissionGate, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, UiTextarea, formatDateTime, formatRelative, useConfirm, useToast } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Member, Permission, Role } from '@/app/types';

const session = useSession();
const confirm = useConfirm();
const toast = useToast();
const tab = ref(session.can('users.view') ? 'users' : 'roles');
const members = useApiQuery(['users'], () => api.get<{ data: Member[] }>('/users').then((r) => r.data), { enabled: () => session.can(['users.view', 'users.manage']) });
const roles = useApiQuery(['roles'], () => api.get<{ data: Role[] }>('/roles').then((r) => r.data));
const permissions = useApiQuery(['permissions'], () => api.get<{ data: Permission[] }>('/permissions').then((r) => r.data));
const limit = computed(() => session.context?.entitlements.limits['users.max']);
const activeCount = computed(() => members.data.value?.filter((m) => m.status === 'active').length ?? 0);

const randomPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('').replace(/(.{3})(?=.)/g, '$1-');
const userOpen = ref(false);
const editing = ref<Member | null>(null);
const userForm = reactive({ name: '', email: '', temporaryPassword: '', roleIds: [] as string[], invite: false });
const canInvite = computed(() => !!session.context?.capabilities?.email);
function openUser(m?: Member) {
  editing.value = m ?? null;
  Object.assign(userForm, m ? { name: m.name, email: m.email, temporaryPassword: '', roleIds: m.roles.map((r) => r.id), invite: false } : { name: '', email: '', temporaryPassword: randomPassword(), roleIds: [], invite: canInvite.value });
  userOpen.value = true;
}
const saveUser = useApiMutation(
  () => (editing.value ? api.patch(`/users/${editing.value.id}`, { name: userForm.name, roleIds: editing.value.isOwner || editing.value.id === session.context?.member.id ? undefined : userForm.roleIds }) : api.post<{ data: { existingAccount: boolean; invited: boolean } }>('/users', { name: userForm.name, email: userForm.email, roleIds: userForm.roleIds, temporaryPassword: userForm.invite ? undefined : userForm.temporaryPassword })),
  {
    success: () => (editing.value ? 'User updated' : 'User created'),
    invalidate: [['users'], ['roles']],
    onSuccess: (r) => {
      if (!editing.value) {
        const d = (r as { data?: { existingAccount?: boolean; invited?: boolean } }).data;
        if (d?.existingAccount) toast.info('Existing account added', `${userForm.email} already had an account and can sign in with their own password.`);
        else if (d?.invited) toast.success('Invitation sent', `${userForm.email} will receive a link to choose a password.`);
        else toast.info('Share the temporary password', `${userForm.email} · ${userForm.temporaryPassword} — they'll set their own on first sign-in.`);
      }
      userOpen.value = false;
    },
  },
);
const setStatus = useApiMutation(({ m, active }: { m: Member; active: boolean }) => api.post(`/users/${m.id}/${active ? 'activate' : 'deactivate'}`), { success: 'User updated', invalidate: [['users']] });
async function toggle(m: Member) {
  if (m.status === 'active') {
    const r = await confirm({ title: `Deactivate ${m.name}?`, message: 'They lose access to this business immediately. Their history is kept.', confirmLabel: 'Deactivate', tone: 'danger' });
    if (!r.confirmed) return;
  }
  setStatus.mutate({ m, active: m.status !== 'active' });
}
const resetPw = useApiMutation(({ m, pw }: { m: Member; pw: string }) => api.post(`/users/${m.id}/reset-password`, { temporaryPassword: pw }), {});
async function reset(m: Member) {
  const pw = randomPassword();
  const r = await confirm({ title: `Reset ${m.name}'s password?`, message: `Their sessions will be signed out and they must choose a new password. Temporary password: ${pw}`, confirmLabel: 'Reset password' });
  if (r.confirmed) resetPw.mutate({ m, pw }, { onSuccess: () => toast.success('Password reset', `Give ${m.email} the temporary password: ${pw}`) });
}
const activityFor = ref<Member | null>(null);
const activity = useApiQuery(computed(() => ['users', 'activity', activityFor.value?.id]), () => api.get<{ data: { id: string; summary: string; action: string; createdAt: string }[] }>(`/users/${activityFor.value!.id}/activity`).then((r) => r.data), { enabled: () => !!activityFor.value });

// Roles
const roleOpen = ref(false);
const roleEditing = ref<Role | null>(null);
const roleForm = reactive({ name: '', description: '', permissions: [] as string[] });
const grouped = computed(() => {
  const g = new Map<string, Permission[]>();
  for (const p of permissions.data.value ?? []) g.set(p.group, [...(g.get(p.group) ?? []), p]);
  return [...g.entries()];
});
function openRole(r?: Role) {
  roleEditing.value = r ?? null;
  Object.assign(roleForm, r ? { name: r.name, description: r.description ?? '', permissions: [...r.permissions] } : { name: '', description: '', permissions: [] });
  roleOpen.value = true;
}
function togglePerm(code: string, on: boolean) {
  roleForm.permissions = on ? [...new Set([...roleForm.permissions, code])] : roleForm.permissions.filter((c) => c !== code);
}
function toggleGroup(perms: Permission[], on: boolean) {
  for (const p of perms) togglePerm(p.code, on);
}
const saveRole = useApiMutation(() => (roleEditing.value ? api.put(`/roles/${roleEditing.value.id}`, roleForm) : api.post('/roles', roleForm)), { success: 'Role saved', invalidate: [['roles']], onSuccess: () => (roleOpen.value = false) });
const deleteRole = useApiMutation((r: Role) => api.delete(`/roles/${r.id}`), { success: 'Role deleted', invalidate: [['roles']] });
async function removeRole(r: Role) {
  if ((await confirm({ title: `Delete role "${r.name}"?`, confirmLabel: 'Delete', tone: 'danger' })).confirmed) deleteRole.mutate(r);
}
const featureLocked = (p: Permission) => session.feature(p.feature) === 'none';
</script>
<template>
  <div class="page">
    <UiPageHeader title="Users & roles" description="Control who can do what. Permissions are enforced on every request, not just hidden in the menu.">
      <template #actions>
        <UiPermissionGate permission="users.manage"><UiButton v-if="tab === 'users'" variant="primary" :icon="Plus" :disabled="limit !== null && limit !== undefined && activeCount >= limit" @click="openUser()">Add user</UiButton></UiPermissionGate>
        <UiPermissionGate permission="roles.manage"><UiButton v-if="tab === 'roles'" variant="primary" :icon="Plus" @click="openRole()">New role</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[...(session.can('users.view') ? [{ key: 'users', label: 'Users', count: activeCount }] : []), { key: 'roles', label: 'Roles', count: roles.data.value?.length }]" class="mb" />
    <UiAlert v-if="tab === 'users' && limit !== null && limit !== undefined && activeCount >= limit" tone="warning" class="mb">Your plan allows {{ limit }} active users. <RouterLink to="/settings/subscription">Upgrade</RouterLink> to add more, or deactivate someone.</UiAlert>

    <UiCard v-if="tab === 'users'" flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'User' }, { key: 'roles', label: 'Roles' }, { key: 'lastActiveAt', label: 'Last active', hideBelow: 'md' }, { key: 'status', label: 'Status', hideBelow: 'sm' }, { key: 'menu', label: '', width: '56px' }]" :rows="members.data.value" :loading="members.isLoading.value">
        <template #cell-name="{ row }">
          <div class="user"><UiAvatar :name="row.name" /><div><div class="cell-title">{{ row.name }}<span v-if="row.id === session.context?.member.id" class="subtle"> (you)</span></div><div class="cell-sub">{{ row.email }}</div></div></div>
        </template>
        <template #cell-roles="{ row }"><span v-for="r in row.roles" :key="r.id" class="role-chip">{{ r.name }}</span></template>
        <template #cell-lastActiveAt="{ row }"><span class="muted">{{ row.lastActiveAt ? formatRelative(row.lastActiveAt) : 'Never' }}</span></template>
        <template #cell-status="{ row }"><UiStatusBadge v-if="row.mustChangePassword && row.status === 'active'" status="pending" label="Invited" /><UiStatusBadge v-else :status="row.status" /></template>
        <template #cell-menu="{ row }">
          <UiDropdown
            v-if="session.can('users.manage') || session.can('audit.view')"
            :items="[
              ...(session.can('users.manage') ? [{ label: 'Edit', icon: Pencil, onSelect: () => openUser(row) }] : []),
              ...(session.can(['users.view', 'audit.view']) ? [{ label: 'Activity', icon: History, onSelect: () => (activityFor = row) }] : []),
              ...(session.can('users.manage') && !row.isOwner ? [{ label: 'Reset password', icon: KeyRound, onSelect: () => reset(row) }, { divider: true, label: '' }, row.status === 'active' ? { label: 'Deactivate', icon: UserX, danger: true, disabled: row.id === session.context?.member.id, onSelect: () => toggle(row) } : { label: 'Activate', icon: UserCheck, onSelect: () => toggle(row) }] : []),
            ]"
          >
            <template #trigger="{ toggle: t }"><UiButton variant="ghost" size="sm" icon-only :icon="MoreHorizontal" label="Actions" @click="t" /></template>
          </UiDropdown>
        </template>
      </UiDataTable>
    </UiCard>

    <div v-else class="roles">
      <div v-for="r in roles.data.value" :key="r.id" class="ui-card role">
        <div class="role__head">
          <span class="role__icon"><ShieldCheck /></span>
          <div class="spacer"><h3>{{ r.name }}</h3><p class="muted">{{ r.description }}</p></div>
        </div>
        <div class="role__meta"><span>{{ r.isOwner ? 'All permissions' : `${r.permissions.length} permissions` }}</span><span>{{ r.memberCount }} user{{ r.memberCount === 1 ? '' : 's' }}</span></div>
        <div v-if="session.can('roles.manage')" class="role__actions">
          <UiButton v-if="!r.isOwner" size="sm" :icon="Pencil" @click="openRole(r)">Edit</UiButton>
          <UiButton v-if="!r.isSystem" size="sm" variant="ghost" :icon="Trash2" @click="removeRole(r)">Delete</UiButton>
          <span v-if="r.isOwner" class="subtle"><Lock class="inline" /> Fixed</span>
        </div>
      </div>
    </div>

    <UiDrawer v-model:open="userOpen" :title="editing ? 'Edit user' : 'Add user'" width="520px">
      <form id="user-form" class="ui-stack" @submit.prevent="saveUser.mutate(undefined)">
        <UiFormField label="Full name" required><template #default="{ id }"><UiTextInput :id="id" v-model="userForm.name" autofocus /></template></UiFormField>
        <UiFormField label="Email" required><template #default="{ id }"><UiTextInput :id="id" v-model="userForm.email" type="email" :disabled="!!editing" /></template></UiFormField>
        <UiSwitch v-if="!editing && canInvite" v-model="userForm.invite" label="Email an invitation" description="They receive a link to choose their own password." />
        <UiFormField v-if="!editing && !userForm.invite" label="Temporary password" hint="Share it securely. They'll choose their own password at first sign-in."><template #default="{ id }"><UiTextInput :id="id" v-model="userForm.temporaryPassword" class="mono" /></template></UiFormField>
        <UiFormField label="Roles" :hint="editing?.isOwner ? 'The owner always has full access.' : editing?.id === session.context?.member.id ? 'You cannot change your own roles.' : undefined">
          <div class="role-picks">
            <UiCheckbox v-for="r in roles.data.value?.filter((x) => !x.isOwner || session.context?.member.isOwner)" :key="r.id" :model-value="userForm.roleIds.includes(r.id)" :label="r.name" :description="r.description ?? undefined" :disabled="!!editing && (editing.isOwner || editing.id === session.context?.member.id)" @update:model-value="(on) => (userForm.roleIds = on ? [...userForm.roleIds, r.id] : userForm.roleIds.filter((x) => x !== r.id))" />
          </div>
        </UiFormField>
      </form>
      <template #footer><UiButton @click="userOpen = false">Cancel</UiButton><UiButton type="submit" form="user-form" variant="primary" :loading="saveUser.isPending.value" :disabled="!userForm.name || !userForm.email || !userForm.roleIds.length">{{ editing ? 'Save' : 'Create user' }}</UiButton></template>
    </UiDrawer>

    <UiDrawer v-model:open="roleOpen" :title="roleEditing ? `Edit ${roleEditing.name}` : 'New role'" width="640px">
      <form id="role-form" class="ui-stack" @submit.prevent="saveRole.mutate(undefined)">
        <UiFormField label="Role name" required><template #default="{ id }"><UiTextInput :id="id" v-model="roleForm.name" /></template></UiFormField>
        <UiFormField label="Description"><template #default="{ id }"><UiTextarea :id="id" v-model="roleForm.description" :rows="2" /></template></UiFormField>
        <div v-for="[group, perms] in grouped" :key="group" class="perm-group">
          <div class="perm-group__head">
            <strong>{{ group }}</strong>
            <button type="button" class="ui-link-button" @click="toggleGroup(perms, !perms.every((p) => roleForm.permissions.includes(p.code)))">{{ perms.every((p) => roleForm.permissions.includes(p.code)) ? 'Clear' : 'Select all' }}</button>
          </div>
          <div class="perm-grid">
            <UiCheckbox v-for="p in perms" :key="p.code" :model-value="roleForm.permissions.includes(p.code)" :description="featureLocked(p) ? 'Module not in your plan' : p.code" @update:model-value="(on) => togglePerm(p.code, on)">{{ p.description }}</UiCheckbox>
          </div>
        </div>
      </form>
      <template #footer><span class="muted count">{{ roleForm.permissions.length }} selected</span><UiButton @click="roleOpen = false">Cancel</UiButton><UiButton type="submit" form="role-form" variant="primary" :loading="saveRole.isPending.value" :disabled="!roleForm.name">Save role</UiButton></template>
    </UiDrawer>

    <UiDrawer :open="!!activityFor" :title="`${activityFor?.name ?? ''} — activity`" width="520px" @update:open="(v) => !v && (activityFor = null)">
      <ul class="timeline">
        <li v-for="a in activity.data.value" :key="a.id"><span class="dot" /><div><p>{{ a.summary }}</p><span class="cell-sub">{{ formatDateTime(a.createdAt, session.timezone) }} · {{ a.action }}</span></div></li>
        <li v-if="activity.data.value && !activity.data.value.length" class="muted">No recorded activity.</li>
      </ul>
    </UiDrawer>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.user { display: flex; align-items: center; gap: var(--space-3); }
.role-chip { display: inline-block; margin: 2px 4px 2px 0; padding: 2px 9px; border-radius: 99px; background: var(--surface-sunken); border: 1px solid var(--border); font-size: var(--text-xs); }
.roles { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: var(--density-gap); }
.role { padding: var(--space-5); display: flex; flex-direction: column; gap: var(--space-3); }
.role__head { display: flex; gap: var(--space-3); }
.role__head h3 { font-size: var(--text-md); }
.role__head p { font-size: var(--text-sm); }
.role__icon { width: 36px; height: 36px; border-radius: var(--radius-md); background: var(--primary-soft); color: var(--primary-text); display: grid; place-items: center; flex-shrink: 0; }
.role__icon svg { width: 18px; height: 18px; }
.role__meta { display: flex; gap: var(--space-4); font-size: var(--text-sm); color: var(--text-muted); }
.role__actions { display: flex; gap: var(--space-2); margin-top: auto; align-items: center; }
.inline { display: inline; width: 13px; height: 13px; vertical-align: -2px; }
.role-picks { display: flex; flex-direction: column; gap: var(--space-3); }
.perm-group { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-4); }
.perm-group__head { display: flex; justify-content: space-between; margin-bottom: var(--space-3); }
.perm-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-3); }
.count { margin-right: auto; }
.timeline { list-style: none; margin: 0; padding: 0; }
.timeline li { display: flex; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--border); }
.dot { width: 8px; height: 8px; border-radius: 99px; background: var(--primary); margin-top: 7px; flex-shrink: 0; }
@media (max-width: 640px) { .perm-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
