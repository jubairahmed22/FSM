import type { MediaCategory } from '@fsm/domain';

export const CATEGORY_LABELS: Record<MediaCategory, string> = {
  before: 'Before',
  during: 'During',
  after: 'After',
  issue: 'Issue',
  completed_work: 'Completed work',
  serial_label: 'Serial / label',
  safety: 'Safety',
  other: 'Other',
};

export const FAILURE_LABELS: Record<string, string> = {
  unsupported_content: 'The file is not a supported photo, video, PDF or 3D scan.',
  size_mismatch: 'The upload was incomplete. Upload it again.',
  checksum_mismatch: 'The stored file does not match what was sent. Upload it again.',
  unreadable_image: 'The image could not be read.',
};

/** Project feed wording (VIS-011). */
export const ACTIVITY_LABELS: Record<string, string> = {
  'project.created': 'Created the project',
  'project.updated': 'Updated the project',
  'project.archived': 'Archived the project',
  'project.restored': 'Restored the project',
  'project.groups_changed': 'Changed the project groups',
  'project.measurement_recorded': 'Recorded a measurement',
  'project.measurement_updated': 'Corrected a measurement',
  'project.measurement_archived': 'Archived a measurement',
  'project.measurement_restored': 'Restored a measurement',
  'project.board_card_added': 'Put the project on a board',
  'project.board_card_moved': 'Moved the project on a board',
  'project.board_card_removed': 'Took the project off a board',
  'project.qr_created': 'Made a QR code for the project',
  'project.qr_replaced': 'Replaced the project QR code',
  'project.qr_revoked': 'Turned off the project QR code',
  'media.uploaded': 'Uploaded',
  'media.rejected': 'Upload rejected',
  'media.processing_failed': 'File check failed',
  'media.updated': 'Edited',
  'media.moved': 'Moved',
  'media.archived': 'Archived',
  'media.restored': 'Restored',
  'media.downloaded': 'Downloaded',
  'media.watermarked_downloaded': 'Downloaded a copy with the logo',
  'media.tagged': 'Tagged',
  'media.annotated': 'Marked up',
  'media.text_scan_requested': 'Scanned for text',
  'media.text_scan_edited': 'Corrected the scanned text',
  'media.text_scan_applied': 'Saved a scanned value to equipment',
  'comparison.created': 'Added a before/after pair',
  'comparison.updated': 'Edited a before/after pair',
  'comparison.archived': 'Archived a before/after pair',
  'comment.created': 'Commented',
  'comment.withdrawn': 'Withdrew a comment',
  'job.created': 'Created the job',
  'job.updated': 'Edited the job',
  'job.status_changed': 'Changed the job status',
  'job.custom_status_changed': 'Changed the job stage',
  'visit.created': 'Added a visit',
  'visit.rescheduled': 'Rescheduled a visit',
  'visit.unscheduled': 'Unscheduled a visit',
  'visit.updated': 'Edited a visit',
  'visit.cancelled': 'Cancelled a visit',
  'visit.assigned': 'Assigned a technician',
  'visit.unassigned': 'Removed a technician',
  'visit.conflict_overridden': 'Booked over a scheduling conflict',
  'job.completed': 'Completed the job',
  'job.completed_with_override': 'Completed the job despite missing requirements',
  'checklist.started': 'Added a checklist',
  'checklist.answered': 'Answered a checklist item',
  'checklist.exception_recorded': 'Recorded a checklist exception',
  'checklist.submitted': 'Submitted a checklist',
  'checklist.exported': 'Downloaded a checklist PDF',
  'checklist.reopened': 'Reopened a checklist',
  'checklist.cancelled': 'Cancelled a checklist',
  'signature.captured': 'Captured a signature',
  'task.created': 'Added a task',
  'task.updated': 'Edited a task',
  'task.completed': 'Completed a task',
  'task.reopened': 'Reopened a task',
  'task.cancelled': 'Cancelled a task',
};

export function formatBytes(bytes: number, locale: string) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`;
}
