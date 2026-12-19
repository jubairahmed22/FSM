/**
 * Permission catalog (PRD 5.2). Permissions are actions on resources; code must check these keys,
 * never role names. Keys are stored in role_permissions, so renaming a key requires a migration.
 */
export const PERMISSIONS = {
  // Workspace
  'organization.settings.manage': 'Manage organization settings and branding',
  'subscription.manage': 'Manage the SaaS subscription and billing',
  'users.read': 'View team members',
  'users.invite': 'Invite users',
  'users.manage': 'Change user roles and deactivate users',
  'roles.manage': 'Create and edit roles and their permissions',
  'audit.read': 'View the organization audit log',
  'data.export': 'Export records to CSV',
  'integrations.manage': 'Manage webhooks and their delivery log',
  // CRM
  'customer.read': 'View all customers',
  'customer.read_assigned': 'View customers of assigned jobs only',
  'customer.create': 'Create customers',
  'customer.update': 'Edit customers, contacts and locations',
  'customer.archive': 'Archive customers',
  'customer.note.create': 'Add notes to customers',
  // Intake
  'request.read': 'View requests',
  'request.create': 'Create requests',
  'request.update': 'Edit and triage requests',
  'request.convert': 'Convert requests to quotes or jobs',
  'request.reopen': 'Reopen declined or closed requests',
  // Catalog
  'service.read': 'View the service catalog',
  'service.manage': 'Manage services, categories and pricing',
  // Quoting
  'quote.read': 'View quotes',
  'quote.create': 'Create and edit draft quotes',
  'quote.send': 'Send quotes to customers',
  'quote.approve_internal': 'Approve quotes internally before sending',
  'quote.void': 'Void quotes',
  // Operations
  'job.read': 'View all jobs',
  'job.read_assigned': 'View assigned jobs and visits only',
  'job.create': 'Create jobs',
  'job.update': 'Edit jobs',
  'job.execute_assigned': 'Update execution fields on assigned visits',
  'job.assign': 'Assign technicians to visits',
  'job.complete': 'Complete jobs when requirements are met',
  'job.complete_override': 'Complete jobs with missing requirements (audited)',
  'visit.complete_assigned': 'Complete assigned visits',
  // Scheduling
  'schedule.read': 'View the schedule',
  'schedule.manage': 'Create, reschedule and cancel visits',
  'schedule.override_conflict': 'Confirm double-bookings with a reason (audited)',
  // Financials
  'invoice.read': 'View invoices',
  'invoice.create': 'Create draft invoices',
  'invoice.issue': 'Issue and send invoices',
  'invoice.void': 'Void invoices',
  'payment.read': 'View payments',
  'payment.record': 'Record payments',
  'payment.refund': 'Refund payments',
  'payment.refund.approve': "Approve other people's refunds above the business's approval amount",
  // Visual documentation (PRD v1.1 Appendix C.9)
  'project.read': 'View all work projects and their media',
  'project.read_assigned': 'View work projects of assigned jobs only',
  'project.manage': 'Create, edit and archive work projects; move media between projects',
  'media.upload': 'Upload photos, videos and files; caption own uploads',
  'media.manage': "Edit and organize anyone's media",
  'media.delete': 'Archive original media (retention controls)',
  'task.manage': 'Create, assign and edit project tasks',
  'checklist.template.manage': 'Create and publish checklist templates',
  'report.create': 'Create photo reports and generate revisions',
  'report.approve': 'Approve or revoke report revisions',
  'share.manage': 'Create and revoke customer share links',
  'collaborator.manage': 'Invite and remove external project collaborators',
  'showcase.manage': 'Build showcases from project photos',
  'showcase.publish': 'Record customer consent, approve showcase photos and publish showcases',
  // Insights
  'reports.view': 'View dashboard and reports',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}
