import {
  BarChart3,
  Briefcase,
  CalendarDays,
  Camera,
  ClipboardList,
  FileText,
  Images,
  LayoutDashboard,
  type LucideIcon,
  Receipt,
  Settings,
  Smartphone,
  Sparkles,
  Users,
  UsersRound,
  Wrench,
} from 'lucide-react';
import type { PermissionKey } from '@fsm/domain';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Shown to members holding any of these; the screen itself checks again. */
  anyOf: readonly PermissionKey[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Permissions that mean office work (lists across the business). Someone with none of these but
 * with field permissions is a technician: they start in the field app (PRD 14.1).
 */
export const OFFICE_WORK: readonly PermissionKey[] = [
  'request.read',
  'job.read',
  'schedule.read',
  'quote.read',
  'invoice.read',
  'customer.read',
  'project.read',
  'reports.view',
  'users.read',
  'organization.settings.manage',
];

/** Doing assigned field work: the technician app (PRD 14). */
export const FIELD_WORK: readonly PermissionKey[] = [
  'job.execute_assigned',
  'visit.complete_assigned',
];

const holds = (permissions: readonly string[], anyOf: readonly string[]) =>
  anyOf.length === 0 || anyOf.some((p) => permissions.includes(p));

export const hasOfficeAccess = (permissions: readonly string[]) =>
  OFFICE_WORK.some((p) => permissions.includes(p));
export const hasFieldAccess = (permissions: readonly string[]) =>
  FIELD_WORK.some((p) => permissions.includes(p));

/** Where a member starts: technicians open to Today, everyone else to the office overview. */
export function homePath(permissions: readonly string[]): string {
  return !hasOfficeAccess(permissions) && hasFieldAccess(permissions)
    ? '/field/today'
    : '/app/overview';
}

/** Office navigation, grouped by workflow (PRD 4.2 sitemap). */
export const OFFICE_NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      {
        label: 'Overview',
        href: '/app/overview',
        icon: LayoutDashboard,
        anyOf: OFFICE_WORK,
      },
    ],
  },
  {
    label: 'Work',
    items: [
      {
        label: 'Requests',
        href: '/app/requests',
        icon: ClipboardList,
        anyOf: ['request.read'],
      },
      {
        label: 'Jobs',
        href: '/app/jobs',
        icon: Briefcase,
        anyOf: ['job.read', 'job.read_assigned'],
      },
      {
        label: 'Projects',
        href: '/app/projects',
        icon: Camera,
        anyOf: ['project.read', 'project.read_assigned'],
      },
      {
        label: 'Photos',
        href: '/app/photos',
        icon: Images,
        anyOf: ['project.read', 'project.read_assigned'],
      },
      {
        label: 'Schedule',
        href: '/app/schedule',
        icon: CalendarDays,
        anyOf: ['schedule.read'],
      },
    ],
  },
  {
    label: 'Customers',
    items: [
      {
        label: 'Customers',
        href: '/app/customers',
        icon: Users,
        anyOf: ['customer.read', 'customer.read_assigned'],
      },
    ],
  },
  {
    label: 'Sales',
    items: [
      {
        label: 'Quotes',
        href: '/app/quotes',
        icon: FileText,
        anyOf: ['quote.read'],
      },
      {
        label: 'Invoices',
        href: '/app/invoices',
        icon: Receipt,
        anyOf: ['invoice.read'],
      },
      {
        label: 'Showcases',
        href: '/app/showcases',
        icon: Sparkles,
        anyOf: ['showcase.manage', 'showcase.publish'],
      },
    ],
  },
  {
    label: 'Team',
    items: [{ label: 'Team', href: '/app/team', icon: UsersRound, anyOf: ['users.read'] }],
  },
  {
    label: 'Services',
    items: [{ label: 'Services', href: '/app/services', icon: Wrench, anyOf: ['service.read'] }],
  },
  {
    label: 'Reports',
    items: [
      {
        label: 'Reports',
        href: '/app/insights/visits',
        icon: BarChart3,
        anyOf: ['reports.view'],
      },
    ],
  },
  {
    label: 'Field',
    items: [{ label: 'Field app', href: '/field/today', icon: Smartphone, anyOf: FIELD_WORK }],
  },
  {
    label: 'Settings',
    items: [
      {
        label: 'Settings',
        href: '/app/settings/business',
        icon: Settings,
        anyOf: [],
      },
    ],
  },
];

/** The navigation a member may use: items they hold a permission for, empty groups dropped. */
export function navFor(permissions: readonly string[]): NavGroup[] {
  return OFFICE_NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => holds(permissions, i.anyOf)),
  })).filter((g) => g.items.length > 0);
}
