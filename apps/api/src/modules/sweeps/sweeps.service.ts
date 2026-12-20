import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  and,
  customers,
  eq,
  jobs,
  jobVisits,
  organizations,
  queueNotification,
  serviceLocations,
  sql,
  type DatabaseHandle,
  type Transaction,
  withTenant,
} from '@fsm/database';
import { organizationFormatter } from '../../common/display-format.js';
import { emailPreferencesUrl } from '../../common/email-preferences-token.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { expireQuoteIfDue } from '../quotes/quote-sharing.service.js';
import { sendAutomaticReviewRequest } from '../jobs/review-requests.service.js';
import { requestWatermarkRemoval } from '../sharing/sharing.service.js';

const BATCH = 200;

export interface SweepResult {
  quotesExpired: number;
  remindersQueued: number;
  watermarkRemovalsQueued: number;
  reviewRequestsSent: number;
}

/**
 * PRD 15.3 / PRD 7.2: the fixed, time-based rules. Every few minutes it expires quotes whose
 * validity date has passed, queues the day-before reminder for booked visits, queues deletion
 * of the logo copies of expired watermarked gallery links, and sends review requests the
 * business set to go out after completion. Due work is read across organizations through
 * narrow database functions; each item is then changed inside its own organization's scope
 * with a conditional update or a row lock, so two API instances running the sweep at once
 * still change and send each item only once.
 */
@Injectable()
export class SweepsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SweepsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap() {
    if (this.config.sweepIntervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.config.sweepIntervalMs);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  private async tick() {
    if (this.running) return;
    this.running = this.runOnce()
      .then((r) => {
        if (Object.values(r).some((n) => n > 0)) {
          this.logger.log(r, 'sweep finished');
        }
      })
      .catch((err: unknown) => this.logger.error(err, 'sweep failed'))
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }

  /** `onlyOrganizationId` keeps a test's sweep away from other tests' data. */
  async runOnce(onlyOrganizationId?: string): Promise<SweepResult> {
    return {
      quotesExpired: await this.expireQuotes(onlyOrganizationId),
      remindersQueued: await this.queueReminders(onlyOrganizationId),
      watermarkRemovalsQueued: await this.queueWatermarkRemovals(onlyOrganizationId),
      reviewRequestsSent: await this.sendReviewRequests(onlyOrganizationId),
    };
  }

  /** VIS-030: review requests the business asked to go out a set time after completion. */
  private async sendReviewRequests(only?: string) {
    const due = await this.database.db.execute<{ organization_id: string; job_id: string }>(
      sql`select * from jobs_due_for_review_request(${BATCH})`,
    );
    let count = 0;
    for (const row of due.rows) {
      if (only && row.organization_id !== only) continue;
      const sent = await withTenant(
        this.database.db,
        { organizationId: row.organization_id },
        (tx) => sendAutomaticReviewRequest(tx, this.config, row.organization_id, row.job_id),
      );
      if (sent) count += 1;
    }
    return count;
  }

  /** VIS-010: watermarked copies of expired (or turned-off) gallery links are deleted. */
  private async queueWatermarkRemovals(only?: string) {
    const due = await this.database.db.execute<{ organization_id: string; link_id: string }>(
      sql`select * from share_links_due_for_watermark_removal(${BATCH})`,
    );
    let count = 0;
    for (const row of due.rows) {
      if (only && row.organization_id !== only) continue;
      const queued = await withTenant(
        this.database.db,
        { organizationId: row.organization_id },
        (tx) => requestWatermarkRemoval(tx, row.organization_id, row.link_id),
      );
      if (queued) count += 1;
    }
    return count;
  }

  private async expireQuotes(only?: string) {
    const due = await this.database.db.execute<{ organization_id: string; quote_id: string }>(
      sql`select * from quotes_due_to_expire(${BATCH})`,
    );
    let count = 0;
    for (const row of due.rows) {
      if (only && row.organization_id !== only) continue;
      const changed = await withTenant(
        this.database.db,
        { organizationId: row.organization_id },
        (tx) => expireQuoteIfDue(tx, row.organization_id, row.quote_id),
      );
      if (changed) count += 1;
    }
    return count;
  }

  private async queueReminders(only?: string) {
    const due = await this.database.db.execute<{ organization_id: string; visit_id: string }>(
      sql`select * from visits_due_for_reminder(${BATCH})`,
    );
    let count = 0;
    for (const row of due.rows) {
      if (only && row.organization_id !== only) continue;
      const queued = await withTenant(
        this.database.db,
        { organizationId: row.organization_id },
        (tx) => this.remind(tx, row.organization_id, row.visit_id),
      );
      if (queued) count += 1;
    }
    return count;
  }

  private async remind(tx: Transaction, org: string, visitId: string): Promise<boolean> {
    // Claims the reminder for this start time; a second instance finds nothing to claim.
    const [visit] = await tx
      .update(jobVisits)
      .set({ reminderSentFor: sql`${jobVisits.startAt}` })
      .where(
        and(
          eq(jobVisits.organizationId, org),
          eq(jobVisits.id, visitId),
          sql`${jobVisits.status} in ('scheduled', 'dispatched')`,
          sql`${jobVisits.startAt} is not null`,
          sql`${jobVisits.reminderSentFor} is distinct from ${jobVisits.startAt}`,
        ),
      )
      .returning({
        jobId: jobVisits.jobId,
        startAt: jobVisits.startAt,
        endAt: jobVisits.endAt,
        timezone: jobVisits.timezone,
      });
    if (!visit?.startAt) return false;
    const [job] = await tx
      .select({
        number: jobs.number,
        title: jobs.title,
        customerId: jobs.customerId,
        instructions: jobs.instructions,
        instructionsShareable: jobs.instructionsShareable,
        locationName: serviceLocations.name,
        line1: serviceLocations.line1,
        city: serviceLocations.city,
        organizationDisplayName: organizations.displayName,
        email: customers.email,
      })
      .from(jobs)
      .innerJoin(
        serviceLocations,
        and(
          eq(serviceLocations.organizationId, jobs.organizationId),
          eq(serviceLocations.id, jobs.serviceLocationId),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, jobs.organizationId))
      .innerJoin(
        customers,
        and(eq(customers.organizationId, jobs.organizationId), eq(customers.id, jobs.customerId)),
      )
      .where(and(eq(jobs.organizationId, org), eq(jobs.id, visit.jobId)));
    if (!job) return false;
    const format = await organizationFormatter(tx, org, visit.timezone);
    await queueNotification(tx, {
      organizationId: org,
      template: 'visit_customer',
      eventType: 'visit.customer_email_requested',
      aggregateType: 'visit',
      aggregateId: visitId,
      recipient: { email: job.email ?? null, customerId: job.customerId },
      customerConsent: true,
      entity: { type: 'job', id: visit.jobId },
      payload: {
        kind: 'reminder',
        organizationDisplayName: job.organizationDisplayName,
        jobNumber: job.number,
        jobTitle: job.title,
        location: [job.locationName, job.line1, job.city].filter(Boolean).join(', '),
        when: visit.endAt
          ? format.window(visit.startAt, visit.endAt, 'full')
          : format.dateTime(visit.startAt, 'full'),
        preferencesUrl: emailPreferencesUrl(
          this.config.publicUrl,
          this.config.authSecret,
          org,
          job.customerId,
        ),
        ...(job.instructionsShareable && job.instructions
          ? { instructions: job.instructions }
          : {}),
      },
    });
    return true;
  }
}
