import { assetRoutes } from './assets.js';
import { auditRoutes } from './audit.js';
import { catalogRoutes } from './catalog.js';
import { priceBookRoutes } from './price-books.js';
import { branchRoutes } from './branches.js';
import { portalRoutes } from './portal.js';
import { customFieldRoutes } from './custom-fields.js';
import { requestRoutes } from './requests.js';
import { requestFormRoutes } from './request-forms.js';
import { quoteRoutes } from './quotes.js';
import { jobRoutes } from './jobs.js';
import { changeOrderRoutes } from './change-orders.js';
import { projectRoutes } from './projects.js';
import { schedulingRoutes } from './scheduling.js';
import { fieldRoutes } from './field.js';
import { checklistRoutes } from './checklists.js';
import { invoiceRoutes } from './invoices.js';
import { reportRoutes } from './reports.js';
import { shareRoutes } from './sharing.js';
import { notificationRoutes } from './notifications.js';
import { insightRoutes } from './insights.js';
import { taskRoutes } from './tasks.js';
import { customerRoutes } from './customers.js';
import { healthRoutes } from './health.js';
import { invitationRoutes } from './invitations.js';
import { meRoutes } from './me.js';
import { organizationRoutes } from './organizations.js';
import type { RouteContract } from './route.js';
import { settingsRoutes } from './settings.js';
import { teamRoutes } from './team.js';
import { webhookRoutes } from './webhooks.js';
import { collaboratorRoutes } from './collaborators.js';
import { textScanRoutes } from './text-scans.js';
import { measurementRoutes } from './measurements.js';
import { onlinePaymentRoutes } from './online-payments.js';
import { paymentAccountRoutes } from './payment-accounts.js';
import { jobStatusRoutes } from './job-statuses.js';
import { showcaseRoutes } from './showcases.js';
import { reviewRequestRoutes } from './review-requests.js';

/** Every implemented route. The API refuses to boot if a handler or contract is unmatched. */
export const ROUTES: readonly RouteContract[] = [
  ...Object.values(healthRoutes),
  ...Object.values(meRoutes),
  ...Object.values(organizationRoutes),
  ...Object.values(teamRoutes),
  ...Object.values(invitationRoutes),
  ...Object.values(settingsRoutes),
  ...Object.values(auditRoutes),
  ...Object.values(customerRoutes),
  ...Object.values(assetRoutes),
  ...Object.values(catalogRoutes),
  ...Object.values(priceBookRoutes),
  ...Object.values(branchRoutes),
  ...Object.values(portalRoutes),
  ...Object.values(customFieldRoutes),
  ...Object.values(requestRoutes),
  ...Object.values(requestFormRoutes),
  ...Object.values(quoteRoutes),
  ...Object.values(jobRoutes),
  ...Object.values(changeOrderRoutes),
  ...Object.values(projectRoutes),
  ...Object.values(schedulingRoutes),
  ...Object.values(fieldRoutes),
  ...Object.values(checklistRoutes),
  ...Object.values(invoiceRoutes),
  ...Object.values(reportRoutes),
  ...Object.values(shareRoutes),
  ...Object.values(taskRoutes),
  ...Object.values(notificationRoutes),
  ...Object.values(insightRoutes),
  ...Object.values(webhookRoutes),
  ...Object.values(collaboratorRoutes),
  ...Object.values(textScanRoutes),
  ...Object.values(measurementRoutes),
  ...Object.values(onlinePaymentRoutes),
  ...Object.values(paymentAccountRoutes),
  ...Object.values(jobStatusRoutes),
  ...Object.values(showcaseRoutes),
  ...Object.values(reviewRequestRoutes),
];
