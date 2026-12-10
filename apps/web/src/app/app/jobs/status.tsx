import {
  Ban,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  CirclePause,
  FilePen,
  Navigation,
  PlayCircle,
  TriangleAlert,
  Truck,
  Wrench,
} from 'lucide-react';
import type { Job, Visit } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

type Status = Job['status'];
type VStatus = Visit['status'];

export const JOB_STATUS_LABELS: Record<Status, string> = {
  draft: 'Draft',
  ready: 'Ready to schedule',
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  on_hold: 'On hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const STYLE: Record<Status, { tone: StatusTone; icon: React.ReactNode }> = {
  draft: { tone: 'neutral', icon: <FilePen /> },
  ready: { tone: 'info', icon: <CircleDashed /> },
  scheduled: { tone: 'info', icon: <CalendarCheck /> },
  in_progress: { tone: 'warning', icon: <PlayCircle /> },
  on_hold: { tone: 'warning', icon: <CirclePause /> },
  completed: { tone: 'success', icon: <CheckCircle2 /> },
  cancelled: { tone: 'neutral', icon: <Ban /> },
};

export function JobStatusBadge({ status }: { status: Status }) {
  return (
    <StatusBadge tone={STYLE[status].tone} icon={STYLE[status].icon}>
      {JOB_STATUS_LABELS[status]}
    </StatusBadge>
  );
}

export const VISIT_STATUS_LABELS: Record<VStatus, string> = {
  unscheduled: 'Unscheduled',
  scheduled: 'Scheduled',
  dispatched: 'Dispatched',
  en_route: 'En route',
  on_site: 'On site',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  missed: 'Missed',
};

const VISIT_STYLE: Record<VStatus, { tone: StatusTone; icon: React.ReactNode }> = {
  unscheduled: { tone: 'warning', icon: <CalendarClock /> },
  scheduled: { tone: 'info', icon: <CalendarCheck /> },
  dispatched: { tone: 'info', icon: <Truck /> },
  en_route: { tone: 'info', icon: <Navigation /> },
  on_site: { tone: 'warning', icon: <Wrench /> },
  in_progress: { tone: 'warning', icon: <PlayCircle /> },
  completed: { tone: 'success', icon: <CheckCircle2 /> },
  cancelled: { tone: 'neutral', icon: <Ban /> },
  missed: { tone: 'danger', icon: <TriangleAlert /> },
};

export function VisitStatusBadge({ status }: { status: VStatus }) {
  return (
    <StatusBadge tone={VISIT_STYLE[status].tone} icon={VISIT_STYLE[status].icon}>
      {VISIT_STATUS_LABELS[status]}
    </StatusBadge>
  );
}

export const PRIORITY_LABELS: Record<Job['priority'], string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

/** "Tue, 26 Mar 2030, 09:00–12:00 (Europe/Paris)" in the visit's own zone. */
export function formatWindow(
  locale: string,
  v: { startAt: string; endAt: string; timezone: string },
  showZone: boolean,
) {
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: v.timezone,
  });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: v.timezone });
  const start = new Date(v.startAt);
  const end = new Date(v.endAt);
  const sameDay = day.format(start) === day.format(end);
  const text = sameDay
    ? `${day.format(start)}, ${time.format(start)}–${time.format(end)}`
    : `${day.format(start)}, ${time.format(start)} – ${day.format(end)}, ${time.format(end)}`;
  return showZone ? `${text} (${v.timezone.replace(/_/g, ' ')})` : text;
}
