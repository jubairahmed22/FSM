import { Controller, Inject } from '@nestjs/common';
import {
  measurementRoutes,
  type ArchiveMeasurementInput,
  type CreateMeasurementInput,
  type MeasurementListQuery,
  type UpdateMeasurementInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { MeasurementsService } from './measurements.service.js';

@Controller()
export class MeasurementsController {
  constructor(@Inject(MeasurementsService) private readonly measurements: MeasurementsService) {}

  @Contract(measurementRoutes.list)
  list(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('query') q: MeasurementListQuery,
  ) {
    return this.measurements.list(t, p.projectId, q);
  }

  @Contract(measurementRoutes.create)
  create(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('body') body: CreateMeasurementInput,
  ) {
    return this.measurements.create(t, p.projectId, body);
  }

  @Contract(measurementRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { measurementId: string },
    @Input('body') body: UpdateMeasurementInput,
  ) {
    return this.measurements.update(t, p.measurementId, body);
  }

  @Contract(measurementRoutes.archive)
  archive(
    @Tenant() t: TenantContext,
    @Input('params') p: { measurementId: string },
    @Input('body') body: ArchiveMeasurementInput,
  ) {
    return this.measurements.archive(t, p.measurementId, body);
  }
}
