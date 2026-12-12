import { Controller, Inject } from '@nestjs/common';
import {
  webhookRoutes,
  type CreateWebhookEndpointInput,
  type UpdateWebhookEndpointInput,
  type WebhookDeliveryQuery,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { WebhooksService } from './webhooks.service.js';

@Controller()
export class WebhooksController {
  constructor(@Inject(WebhooksService) private readonly webhooks: WebhooksService) {}

  @Contract(webhookRoutes.list)
  list(@Tenant() t: TenantContext) {
    return this.webhooks.list(t);
  }

  @Contract(webhookRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateWebhookEndpointInput) {
    return this.webhooks.create(t, body);
  }

  @Contract(webhookRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: { endpointId: string }) {
    return this.webhooks.get(t, p.endpointId);
  }

  @Contract(webhookRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { endpointId: string },
    @Input('body') body: UpdateWebhookEndpointInput,
  ) {
    return this.webhooks.update(t, p.endpointId, body);
  }

  @Contract(webhookRoutes.rotateSecret)
  rotateSecret(@Tenant() t: TenantContext, @Input('params') p: { endpointId: string }) {
    return this.webhooks.rotateSecret(t, p.endpointId);
  }

  @Contract(webhookRoutes.sendTest)
  sendTest(@Tenant() t: TenantContext, @Input('params') p: { endpointId: string }) {
    return this.webhooks.sendTest(t, p.endpointId);
  }

  @Contract(webhookRoutes.deliveries)
  deliveries(@Tenant() t: TenantContext, @Input('query') q: WebhookDeliveryQuery) {
    return this.webhooks.deliveries(t, q);
  }

  @Contract(webhookRoutes.delivery)
  delivery(@Tenant() t: TenantContext, @Input('params') p: { deliveryId: string }) {
    return this.webhooks.delivery(t, p.deliveryId);
  }

  @Contract(webhookRoutes.replay)
  replay(@Tenant() t: TenantContext, @Input('params') p: { deliveryId: string }) {
    return this.webhooks.replay(t, p.deliveryId);
  }
}
