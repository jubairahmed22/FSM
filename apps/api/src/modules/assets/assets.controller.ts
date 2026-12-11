import { Controller, Inject } from '@nestjs/common';
import {
  assetRoutes,
  type AssetListQuery,
  type CreateAssetInput,
  type RecordAssetEventInput,
  type SetJobAssetsInput,
  type UpdateAssetInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { AssetsService } from './assets.service.js';

@Controller()
export class AssetsController {
  constructor(@Inject(AssetsService) private readonly assets: AssetsService) {}

  @Contract(assetRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: AssetListQuery) {
    return this.assets.list(t, q);
  }

  @Contract(assetRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateAssetInput) {
    return this.assets.create(t, body);
  }

  @Contract(assetRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: { assetId: string }) {
    return this.assets.get(t, p.assetId);
  }

  @Contract(assetRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { assetId: string },
    @Input('body') body: UpdateAssetInput,
  ) {
    return this.assets.update(t, p.assetId, body);
  }

  @Contract(assetRoutes.recordEvent)
  recordEvent(
    @Tenant() t: TenantContext,
    @Input('params') p: { assetId: string },
    @Input('body') body: RecordAssetEventInput,
  ) {
    return this.assets.recordEvent(t, p.assetId, body);
  }

  @Contract(assetRoutes.setJobAssets)
  setJobAssets(
    @Tenant() t: TenantContext,
    @Input('params') p: { jobId: string },
    @Input('body') body: SetJobAssetsInput,
  ) {
    return this.assets.setJobAssets(t, p.jobId, body);
  }
}
