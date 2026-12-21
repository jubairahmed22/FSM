import { Controller, Inject } from '@nestjs/common';
import {
  notificationRoutes,
  type AlertListQuery,
  type MarkAlertsReadInput,
  type NotificationListQuery,
  type UpdateNotificationSettingsInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { NotificationsService } from './notifications.service.js';

@Controller()
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Contract(notificationRoutes.getPreferences)
  getPreferences(@Tenant() t: TenantContext) {
    return this.notifications.getPreferences(t);
  }

  @Contract(notificationRoutes.updatePreferences)
  updatePreferences(
    @Tenant() t: TenantContext,
    @Input('body') body: Parameters<NotificationsService['updatePreferences']>[1],
  ) {
    return this.notifications.updatePreferences(t, body);
  }

  @Contract(notificationRoutes.alerts)
  alerts(@Tenant() t: TenantContext, @Input('query') q: AlertListQuery) {
    return this.notifications.alerts(t, q);
  }

  @Contract(notificationRoutes.markAlertsRead)
  markAlertsRead(@Tenant() t: TenantContext, @Input('body') body: MarkAlertsReadInput) {
    return this.notifications.markAlertsRead(t, body);
  }

  @Contract(notificationRoutes.getSettings)
  getSettings(@Tenant() t: TenantContext) {
    return this.notifications.getSettings(t);
  }

  @Contract(notificationRoutes.updateSettings)
  updateSettings(@Tenant() t: TenantContext, @Input('body') body: UpdateNotificationSettingsInput) {
    return this.notifications.updateSettings(t, body);
  }

  @Contract(notificationRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: NotificationListQuery) {
    return this.notifications.list(t, q);
  }

  @Contract(notificationRoutes.sendTest)
  sendTest(@Tenant() t: TenantContext) {
    return this.notifications.sendTest(t);
  }
}
