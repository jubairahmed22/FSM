import { Module } from '@nestjs/common';
import { OrganizationProvisioningService } from './organization-provisioning.service.js';
import { OrganizationsController } from './organizations.controller.js';

@Module({
  controllers: [OrganizationsController],
  providers: [OrganizationProvisioningService],
  exports: [OrganizationProvisioningService],
})
export class OrganizationsModule {}
