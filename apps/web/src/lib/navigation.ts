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
  Sparkles,
  Users,
  UsersRound,
  Wrench,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /**
   * Where the screen is delivered (traceability epic). Items without `available` are shown
   * disabled with this explanation, so no control is silently non-functional (PRD A.1).
   */
  epic: string;
  available?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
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
        epic: 'EPIC-12',
        available: true,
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
        epic: 'EPIC-05',
        available: true,
      },
      { label: 'Jobs', href: '/app/jobs', icon: Briefcase, epic: 'EPIC-07', available: true },
      {
        label: 'Projects',
        href: '/app/projects',
        icon: Camera,
        epic: 'E-VIS-01',
        available: true,
      },
      {
        label: 'Photos',
        href: '/app/photos',
        icon: Images,
        epic: 'E-VIS-03',
        available: true,
      },
      {
        label: 'Schedule',
        href: '/app/schedule',
        icon: CalendarDays,
        epic: 'EPIC-08',
        available: true,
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
        epic: 'EPIC-04',
        available: true,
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
        epic: 'EPIC-06',
        available: true,
      },
      {
        label: 'Invoices',
        href: '/app/invoices',
        icon: Receipt,
        epic: 'EPIC-10',
        available: true,
      },
      {
        label: 'Showcases',
        href: '/app/showcases',
        icon: Sparkles,
        epic: 'E-VIS-11',
        available: true,
      },
    ],
  },
  {
    label: 'Team',
    items: [
      { label: 'Team', href: '/app/team', icon: UsersRound, epic: 'EPIC-01', available: true },
    ],
  },
  {
    label: 'Services',
    items: [
      { label: 'Services', href: '/app/services', icon: Wrench, epic: 'EPIC-05', available: true },
    ],
  },
  {
    label: 'Reports',
    items: [
      {
        label: 'Reports',
        href: '/app/insights/visits',
        icon: BarChart3,
        epic: 'EPIC-12',
        available: true,
      },
    ],
  },
  {
    label: 'Settings',
    items: [
      {
        label: 'Settings',
        href: '/app/settings/business',
        icon: Settings,
        epic: 'EPIC-01',
        available: true,
      },
    ],
  },
];

export function unavailableReason(item: NavItem): string {
  return `${item.label} is not available yet (planned in ${item.epic}).`;
}
