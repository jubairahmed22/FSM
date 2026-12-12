import { Controller, Inject } from '@nestjs/common';
import { textScanRoutes, type ApplyTextScanInput, type UpdateTextScanInput } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { TextScansService } from './text-scans.service.js';

type MediaParams = { mediaId: string };

@Controller()
export class TextScansController {
  constructor(@Inject(TextScansService) private readonly scans: TextScansService) {}

  @Contract(textScanRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.scans.get(t, p.mediaId);
  }

  @Contract(textScanRoutes.request)
  request(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.scans.request(t, p.mediaId);
  }

  @Contract(textScanRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: UpdateTextScanInput,
  ) {
    return this.scans.update(t, p.mediaId, body);
  }

  @Contract(textScanRoutes.apply)
  apply(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: ApplyTextScanInput,
  ) {
    return this.scans.apply(t, p.mediaId, body);
  }
}
