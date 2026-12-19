import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS, isPermissionKey, type PermissionKey } from './permissions.js';
import { ROLE_TEMPLATES, SYSTEM_ROLE_KEYS, type SystemRoleKey } from './roles.js';

const has = (role: SystemRoleKey, p: PermissionKey) => ROLE_TEMPLATES[role].permissions.includes(p);
const roles = (...keys: SystemRoleKey[]) => keys;

/**
 * PRD 5.2 permission matrix, one row per table line. `yes` lists the roles that must hold every
 * permission; all other roles must hold none of them.
 */
const MATRIX: { row: string; permissions: PermissionKey[]; yes: SystemRoleKey[] }[] = [
  {
    row: 'Customers: read (all)',
    permissions: ['customer.read'],
    yes: roles('owner', 'admin', 'dispatcher', 'finance', 'read_only'),
  },
  {
    row: 'Customers: read (technician — assigned jobs only)',
    permissions: ['customer.read_assigned'],
    yes: roles('owner', 'admin', 'technician'),
  },
  {
    row: 'Customers: create/update',
    permissions: ['customer.create', 'customer.update'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Customers: technician limited notes',
    permissions: ['customer.note.create'],
    yes: roles('owner', 'admin', 'dispatcher', 'technician'),
  },
  {
    row: 'Quotes: create/send',
    permissions: ['quote.create', 'quote.send'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Quotes: view (finance view only)',
    permissions: ['quote.read'],
    yes: roles('owner', 'admin', 'dispatcher', 'finance', 'read_only'),
  },
  {
    row: 'Jobs: create/update',
    permissions: ['job.create', 'job.update'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Jobs: technician assigned execution fields',
    permissions: ['job.read_assigned', 'job.execute_assigned'],
    yes: roles('owner', 'admin', 'technician'),
  },
  {
    row: 'Schedule: assign/reassign',
    permissions: ['schedule.manage', 'job.assign'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Schedule: view only',
    permissions: ['schedule.read'],
    yes: roles('owner', 'admin', 'dispatcher', 'read_only'),
  },
  {
    row: 'Job completion (owner/admin)',
    permissions: ['job.complete'],
    yes: roles('owner', 'admin'),
  },
  {
    row: 'Job completion: dispatcher override only',
    permissions: ['job.complete_override'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Job completion: technician assigned visits',
    permissions: ['visit.complete_assigned'],
    yes: roles('owner', 'admin', 'technician'),
  },
  {
    row: 'Invoices: issue (dispatcher only when granted)',
    permissions: ['invoice.issue'],
    yes: roles('owner', 'admin', 'finance'),
  },
  {
    row: 'Payments/refunds (dispatcher record only when granted)',
    permissions: ['payment.record', 'payment.refund'],
    yes: roles('owner', 'admin', 'finance'),
  },
  {
    row: 'Projects: view all (Appendix C.9)',
    permissions: ['project.read'],
    yes: roles('owner', 'admin', 'dispatcher', 'finance', 'read_only'),
  },
  {
    row: 'Projects: technician assigned only',
    permissions: ['project.read_assigned'],
    yes: roles('owner', 'admin', 'technician'),
  },
  {
    row: 'Projects: manage, organize media',
    permissions: ['project.manage', 'media.manage'],
    yes: roles('owner', 'admin', 'dispatcher'),
  },
  {
    row: 'Media: capture/upload',
    permissions: ['media.upload'],
    yes: roles('owner', 'admin', 'dispatcher', 'technician', 'finance'),
  },
  {
    row: 'Media: archive originals (no default for dispatcher)',
    permissions: ['media.delete'],
    yes: roles('owner', 'admin'),
  },
  {
    row: 'Reports: create (technician on assigned projects)',
    permissions: ['report.create'],
    yes: roles('owner', 'admin', 'dispatcher', 'technician', 'finance'),
  },
  {
    row: 'Reports: approve',
    permissions: ['report.approve'],
    yes: roles('owner', 'admin', 'finance'),
  },
  {
    row: 'Customer share links',
    permissions: ['share.manage'],
    yes: roles('owner', 'admin', 'dispatcher', 'finance'),
  },
  {
    row: 'Users/roles',
    permissions: ['users.invite', 'users.manage', 'roles.manage'],
    yes: roles('owner', 'admin'),
  },
  {
    row: 'Subscription/billing (owner only)',
    permissions: ['subscription.manage'],
    yes: roles('owner'),
  },
];

describe('[PRD 5.2] system role templates', () => {
  for (const { row, permissions, yes } of MATRIX) {
    it(`matches the matrix row "${row}"`, () => {
      for (const role of SYSTEM_ROLE_KEYS) {
        for (const p of permissions) {
          expect(has(role, p), `${role} / ${p}`).toBe(yes.includes(role));
        }
      }
    });
  }

  it('gives the owner every permission', () => {
    expect([...ROLE_TEMPLATES.owner.permissions].sort()).toEqual([...ALL_PERMISSION_KEYS].sort());
  });

  it('read-only manager has no create/update/delete permissions', () => {
    const writes = ROLE_TEMPLATES.read_only.permissions.filter(
      (p) => !p.endsWith('.read') && p !== 'reports.view',
    );
    expect(writes).toEqual([]);
  });

  it('templates only reference catalog keys and contain no duplicates', () => {
    for (const role of SYSTEM_ROLE_KEYS) {
      const perms = ROLE_TEMPLATES[role].permissions;
      expect(perms.every(isPermissionKey)).toBe(true);
      expect(new Set(perms).size).toBe(perms.length);
    }
  });
});

describe('permission groups', () => {
  it('place every catalog permission in exactly one named group', async () => {
    const { PERMISSION_GROUPS } = await import('./permissions.js');
    const keys = PERMISSION_GROUPS.flatMap((g) => g.keys);
    expect(keys).toEqual(ALL_PERMISSION_KEYS);
    expect(PERMISSION_GROUPS.map((g) => g.label)).not.toContain('Other');
  });
});
