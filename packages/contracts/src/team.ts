import { z } from 'zod';
import { ALL_PERMISSION_KEYS } from '@fsm/domain';
import { defineRoute } from './route.js';
import { BusinessHoursSchema } from './settings.js';

export const RoleSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    systemKey: z.string().nullable(),
    description: z.string(),
    permissions: z.array(z.string()),
    /** Active and deactivated members holding the role. */
    memberCount: z.int(),
    version: z.int(),
  })
  .meta({ id: 'RoleSummary' });

const RoleFields = {
  name: z.string().trim().min(1, 'Give the role a name').max(60),
  description: z.string().trim().max(300).default(''),
  permissions: z
    .array(z.enum(ALL_PERMISSION_KEYS as [string, ...string[]]))
    .max(ALL_PERMISSION_KEYS.length)
    .transform((keys) => [...new Set(keys)].sort()),
};

/** A custom role (PRD 5.2): any set of catalog permissions the person creating it holds. */
export const CreateRoleSchema = z.object(RoleFields).meta({ id: 'CreateRole' });

/** System roles keep their name; the Owner role cannot be changed. */
export const UpdateRoleSchema = z
  .object({ ...RoleFields, version: z.int().min(1) })
  .meta({ id: 'UpdateRole' });

export type CreateRoleInput = z.output<typeof CreateRoleSchema>;
export type UpdateRoleInput = z.output<typeof UpdateRoleSchema>;

export const MemberSchema = z
  .object({
    id: z.uuid(),
    user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
    role: z.object({ id: z.uuid(), name: z.string(), systemKey: z.string().nullable() }),
    status: z.enum(['active', 'deactivated']),
    joinedAt: z.iso.datetime({ offset: true }),
    jobTitle: z.string(),
    skills: z.array(z.string()),
    /** Personal working week; null when the organization's business hours apply (TEAM-002). */
    workingHours: BusinessHoursSchema.nullable(),
    /** ORG-005: the branches the member works in; null means every branch. */
    branchScope: z.array(z.object({ id: z.uuid(), name: z.string() })).nullable(),
    version: z.int(),
  })
  .meta({ id: 'Member' });

const Skill = z.string().trim().min(1).max(40);

/** TEAM-001/002. Skills are kept in the order given, without case-insensitive duplicates. */
export const UpdateMemberProfileSchema = z
  .object({
    jobTitle: z.string().trim().max(80),
    skills: z.array(Skill).max(30, 'Up to 30 skills'),
    workingHours: BusinessHoursSchema.nullable(),
    /** Branch ids the member is limited to; null for every branch (ORG-005). */
    branchScope: z
      .array(z.uuid())
      .min(1, 'Choose at least one branch, or allow every branch')
      .max(50)
      .transform((ids) => [...new Set(ids)])
      .nullable(),
  })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateMemberProfile' });

export type UpdateMemberProfileInput = z.output<typeof UpdateMemberProfileSchema>;

export const UpdateMemberSchema = z
  .object({
    roleId: z.uuid().optional(),
    status: z.enum(['active', 'deactivated']).optional(),
  })
  .refine((v) => v.roleId !== undefined || v.status !== undefined, 'Change the role or the status')
  .meta({ id: 'UpdateMember' });

export type UpdateMemberInput = z.infer<typeof UpdateMemberSchema>;
export type RoleSummary = z.infer<typeof RoleSummarySchema>;
export type Member = z.infer<typeof MemberSchema>;

export const teamRoutes = {
  listMembers: defineRoute({
    operationId: 'listMembers',
    method: 'get',
    path: '/members',
    summary: 'Team members of the current organization',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.read' },
    responses: { 200: z.object({ data: z.array(MemberSchema) }) },
  }),
  updateMember: defineRoute({
    operationId: 'updateMember',
    method: 'patch',
    path: '/members/{membershipId}',
    summary: 'Change a member’s role or deactivate/reactivate them',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.manage' },
    request: { params: z.object({ membershipId: z.uuid() }), body: UpdateMemberSchema },
    responses: { 200: MemberSchema },
    errors: [404, 409],
  }),
  updateMemberProfile: defineRoute({
    operationId: 'updateMemberProfile',
    method: 'patch',
    path: '/members/{membershipId}/profile',
    summary: 'Edit a member’s job title, skills and working hours (TEAM-001/002); audited',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.manage' },
    request: { params: z.object({ membershipId: z.uuid() }), body: UpdateMemberProfileSchema },
    responses: { 200: MemberSchema },
    errors: [404, 409],
  }),
  listRoles: defineRoute({
    operationId: 'listRoles',
    method: 'get',
    path: '/roles',
    summary: 'Roles of the current organization with their permissions',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.read' },
    responses: { 200: z.object({ data: z.array(RoleSummarySchema) }) },
  }),
  createRole: defineRoute({
    operationId: 'createRole',
    method: 'post',
    path: '/roles',
    summary: 'Create a custom role from permissions the caller holds',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'roles.manage' },
    request: { body: CreateRoleSchema },
    responses: { 201: RoleSummarySchema },
    errors: [409],
  }),
  updateRole: defineRoute({
    operationId: 'updateRole',
    method: 'put',
    path: '/roles/{roleId}',
    summary:
      "Change a role's name, description and permissions; the Owner role and the caller's own role are locked",
    tags: ['Team'],
    access: { kind: 'organization', permission: 'roles.manage' },
    request: { params: z.object({ roleId: z.uuid() }), body: UpdateRoleSchema },
    responses: { 200: RoleSummarySchema },
    errors: [404, 409],
  }),
  deleteRole: defineRoute({
    operationId: 'deleteRole',
    method: 'delete',
    path: '/roles/{roleId}',
    summary: 'Delete a custom role that no member or pending invitation uses',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'roles.manage' },
    request: { params: z.object({ roleId: z.uuid() }) },
    responses: { 204: null },
    errors: [404, 409],
  }),
} as const;
