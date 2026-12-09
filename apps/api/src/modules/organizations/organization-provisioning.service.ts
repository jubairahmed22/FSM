import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseHandle } from '@fsm/database';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import {
  provisionOrganization,
  type ProvisionOrganizationInput,
  type ProvisionedOrganization,
} from './provision-organization.js';

@Injectable()
export class OrganizationProvisioningService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  provision(input: Omit<ProvisionOrganizationInput, 'request'>): Promise<ProvisionedOrganization> {
    return provisionOrganization(this.database.db, { ...input, request: currentRequestContext() });
  }
}
