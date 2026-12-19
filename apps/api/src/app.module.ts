import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { SweepsModule } from './modules/sweeps/sweeps.module.js';
import { APP_GUARD, APP_INTERCEPTOR, DiscoveryModule } from '@nestjs/core';
import { AccessGuard } from './common/access.guard.js';
import { ContractInterceptor } from './common/contract.interceptor.js';
import { APP_CONFIG, type AppConfig } from './config.js';
import { DatabaseModule } from './database/database.module.js';
import { StorageModule } from './storage/storage.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { OrganizationsModule } from './modules/organizations/organizations.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { AssetsModule } from './modules/assets/assets.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { RequestsModule } from './modules/requests/requests.module.js';
import { QuotesModule } from './modules/quotes/quotes.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { SchedulingModule } from './modules/scheduling/scheduling.module.js';
import { FieldModule } from './modules/field/field.module.js';
import { ChecklistsModule } from './modules/checklists/checklists.module.js';
import { InvoicesModule } from './modules/invoices/invoices.module.js';
import { OnlinePaymentsModule } from './modules/payments/online-payments.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { SharingModule } from './modules/sharing/sharing.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { InsightsModule } from './modules/insights/insights.module.js';
import { RequestFormsModule } from './modules/request-forms/request-forms.module.js';
import { RateLimitModule } from './rate-limit/rate-limiter.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { TeamModule } from './modules/team/team.module.js';
import { CollaboratorsModule } from './modules/collaborators/collaborators.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { PortalModule } from './modules/portal/portal.module.js';
import { CustomFieldsModule } from './modules/custom-fields/custom-fields.module.js';
import { WebhooksModule } from './modules/webhooks/webhooks.module.js';

@Module({})
export class AppModule {
  /** `extraControllers` exists for tests that exercise the framework with throwaway routes. */
  static register(config: AppConfig, extraControllers: Type[] = []): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        DiscoveryModule,
        DatabaseModule,
        StorageModule,
        RateLimitModule,
        IdentityModule,
        OrganizationsModule,
        TeamModule,
        CollaboratorsModule,
        BranchesModule,
        PortalModule,
        CustomFieldsModule,
        WebhooksModule,
        SettingsModule,
        AuditModule,
        CustomersModule,
        CatalogModule,
        AssetsModule,
        RequestsModule,
        RequestFormsModule,
        QuotesModule,
        JobsModule,
        ProjectsModule,
        SchedulingModule,
        FieldModule,
        ChecklistsModule,
        InvoicesModule,
        OnlinePaymentsModule,
        ReportsModule,
        SharingModule,
        NotificationsModule,
        InsightsModule,
        SweepsModule,
      ],
      controllers: [HealthController, ...extraControllers],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_INTERCEPTOR, useClass: ContractInterceptor },
      ],
      exports: [APP_CONFIG],
    };
  }
}
