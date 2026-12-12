import { ALL_PERMISSION_KEYS, type PermissionKey } from './permissions.js';

/**
 * Default system role templates (PRD 5.1 / 5.2 matrix). Each organization receives editable copies
 * of these at creation. Decisions where the PRD matrix is silent are marked ASSUMPTION and are
 * listed in docs/plan/01-kickoff-assessment-and-plan.md.
 */
export const SYSTEM_ROLE_KEYS = [
  'owner',
  'admin',
  'dispatcher',
  'technician',
  'finance',
  'read_only',
] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export interface RoleTemplate {
  key: SystemRoleKey;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
}

const OFFICE_READ: PermissionKey[] = [
  'customer.read',
  'request.read',
  'service.read',
  'quote.read',
  'job.read',
  'schedule.read',
  'reports.view',
  'project.read',
];

const ADMIN: PermissionKey[] = ALL_PERMISSION_KEYS.filter(
  // Subscription ownership stays with the owner unless explicitly delegated (PRD 5.2 footnote).
  (p) => p !== 'subscription.manage',
);

export const ROLE_TEMPLATES: Record<SystemRoleKey, RoleTemplate> = {
  owner: {
    key: 'owner',
    name: 'Owner',
    description: 'Full organization access, billing, roles and exports.',
    permissions: ALL_PERMISSION_KEYS,
  },
  admin: {
    key: 'admin',
    name: 'Admin',
    description: 'Operational and configuration access. Subscription remains owner-only.',
    permissions: ADMIN,
  },
  dispatcher: {
    key: 'dispatcher',
    name: 'Dispatcher',
    description: 'Customers, requests, quotes, jobs, schedule and assignments.',
    permissions: [
      ...OFFICE_READ,
      'users.read',
      'customer.create',
      'customer.update',
      'customer.archive',
      'customer.note.create',
      'request.create',
      'request.update',
      'request.convert',
      'quote.create',
      'quote.send',
      'job.create',
      'job.update',
      'job.assign',
      // PRD matrix: dispatcher job completion is "override only".
      'job.complete_override',
      'schedule.manage',
      'schedule.override_conflict',
      'project.manage',
      'media.upload',
      'media.manage',
      'task.manage',
      'report.create',
      'share.manage',
      // PRD v1.1 role table: managers invite and remove project collaborators.
      'collaborator.manage',
      // VIS-029: dispatchers can draft showcases; publishing stays with owners and admins.
      'showcase.manage',
      // PRD matrix: invoice issue is "permission-based" and payments "record only if granted":
      // read access by default, issuing/recording must be granted explicitly. ASSUMPTION.
      'invoice.read',
    ],
  },
  technician: {
    key: 'technician',
    name: 'Technician',
    description: 'Assigned jobs and visits, checklists, notes, time and completion.',
    permissions: [
      'customer.read_assigned',
      'customer.note.create',
      'service.read',
      'job.read_assigned',
      'job.execute_assigned',
      'visit.complete_assigned',
      'project.read_assigned',
      'media.upload',
      // Plan §12.4: technicians draft reports for the projects they can see.
      'report.create',
    ],
  },
  finance: {
    key: 'finance',
    name: 'Finance',
    description: 'Invoices, payments and refunds; quotes view only.',
    permissions: [
      'customer.read',
      'service.read',
      'quote.read',
      'job.read',
      'reports.view',
      'project.read',
      'media.upload',
      'report.create',
      'report.approve',
      'share.manage',
      'invoice.read',
      'invoice.create',
      'invoice.issue',
      'invoice.void',
      'payment.read',
      'payment.record',
      'payment.refund',
    ],
  },
  read_only: {
    key: 'read_only',
    name: 'Read-only manager',
    description: 'View permitted reports and records; no changes.',
    permissions: [...OFFICE_READ, 'invoice.read', 'payment.read'],
  },
};
