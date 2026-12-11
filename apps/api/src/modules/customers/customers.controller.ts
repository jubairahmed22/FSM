import { Controller, Inject } from '@nestjs/common';
import {
  customerRoutes,
  type CreateContactInput,
  type CreateCustomerInput,
  type CreateLocationInput,
  type CustomerImportInput,
  type CustomerImportPreviewInput,
  type CustomerListQuery,
  type DuplicateQuery,
  type PublicEmailPreferencesLookup,
  type UpdatePublicEmailPreferencesInput,
  type UpdateContactInput,
  type UpdateCustomerInput,
  type UpdateLocationInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { CustomersService } from './customers.service.js';

type CustomerParams = { customerId: string };
type ContactParams = { customerId: string; contactId: string };
type LocationParams = { locationId: string };

/**
 * CRM (EPIC-04). Static paths (/customers/export, /customers/duplicates, /customers/import) are declared before
 * /customers/{customerId} so the router matches them first.
 */
@Controller()
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly customers: CustomersService) {}

  @Contract(customerRoutes.publicEmailPreferences)
  publicEmailPreferences(@Input('body') body: PublicEmailPreferencesLookup) {
    return this.customers.publicEmailPreferences(body.token);
  }

  @Contract(customerRoutes.updatePublicEmailPreferences)
  updatePublicEmailPreferences(@Input('body') body: UpdatePublicEmailPreferencesInput) {
    return this.customers.updatePublicEmailPreferences(body.token, body.serviceEmails);
  }

  @Contract(customerRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: CustomerListQuery) {
    return this.customers.list(t, q);
  }

  @Contract(customerRoutes.export)
  export(
    @Tenant() t: TenantContext,
    @Input('query') q: Omit<CustomerListQuery, 'limit' | 'cursor'>,
  ) {
    return this.customers.export(t, q);
  }

  @Contract(customerRoutes.duplicates)
  duplicates(@Tenant() t: TenantContext, @Input('query') q: DuplicateQuery) {
    return this.customers.duplicates(t, q);
  }

  @Contract(customerRoutes.importPreview)
  importPreview(@Tenant() t: TenantContext, @Input('body') body: CustomerImportPreviewInput) {
    return this.customers.importPreview(t, body);
  }

  @Contract(customerRoutes.import)
  import(@Tenant() t: TenantContext, @Input('body') body: CustomerImportInput) {
    return this.customers.import(t, body);
  }

  @Contract(customerRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateCustomerInput) {
    return this.customers.create(t, body);
  }

  @Contract(customerRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: CustomerParams) {
    return this.customers.get(t, p.customerId);
  }

  @Contract(customerRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: CustomerParams,
    @Input('body') body: UpdateCustomerInput,
  ) {
    return this.customers.update(t, p.customerId, body);
  }

  @Contract(customerRoutes.archive)
  archive(@Tenant() t: TenantContext, @Input('params') p: CustomerParams) {
    return this.customers.setArchived(t, p.customerId, true);
  }

  @Contract(customerRoutes.restore)
  restore(@Tenant() t: TenantContext, @Input('params') p: CustomerParams) {
    return this.customers.setArchived(t, p.customerId, false);
  }

  @Contract(customerRoutes.timeline)
  timeline(@Tenant() t: TenantContext, @Input('params') p: CustomerParams) {
    return this.customers.timeline(t, p.customerId);
  }

  @Contract(customerRoutes.addNote)
  addNote(
    @Tenant() t: TenantContext,
    @Input('params') p: CustomerParams,
    @Input('body') body: { body: string },
  ) {
    return this.customers.addNote(t, p.customerId, body.body);
  }

  @Contract(customerRoutes.addContact)
  addContact(
    @Tenant() t: TenantContext,
    @Input('params') p: CustomerParams,
    @Input('body') body: CreateContactInput,
  ) {
    return this.customers.addContact(t, p.customerId, body);
  }

  @Contract(customerRoutes.updateContact)
  updateContact(
    @Tenant() t: TenantContext,
    @Input('params') p: ContactParams,
    @Input('body') body: UpdateContactInput,
  ) {
    return this.customers.updateContact(t, p.customerId, p.contactId, body);
  }

  @Contract(customerRoutes.removeContact)
  removeContact(@Tenant() t: TenantContext, @Input('params') p: ContactParams) {
    return this.customers.removeContact(t, p.customerId, p.contactId);
  }

  @Contract(customerRoutes.addLocation)
  addLocation(
    @Tenant() t: TenantContext,
    @Input('params') p: CustomerParams,
    @Input('body') body: CreateLocationInput,
  ) {
    return this.customers.addLocation(t, p.customerId, body);
  }

  @Contract(customerRoutes.getLocation)
  getLocation(@Tenant() t: TenantContext, @Input('params') p: LocationParams) {
    return this.customers.getLocation(t, p.locationId);
  }

  @Contract(customerRoutes.updateLocation)
  updateLocation(
    @Tenant() t: TenantContext,
    @Input('params') p: LocationParams,
    @Input('body') body: UpdateLocationInput,
  ) {
    return this.customers.updateLocation(t, p.locationId, body);
  }
}
