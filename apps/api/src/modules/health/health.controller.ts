import { Controller, Inject } from '@nestjs/common';
import { healthRoutes } from '@fsm/contracts';
import type { DatabaseHandle } from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import { Contract } from '../../common/contract.js';
import { DATABASE } from '../../database/database.module.js';

@Controller()
export class HealthController {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  @Contract(healthRoutes.live)
  live() {
    return { status: 'ok' };
  }

  @Contract(healthRoutes.ready)
  async ready() {
    try {
      await this.database.ping();
    } catch {
      throw new ApiError(503, 'not_ready', 'The database is unreachable.');
    }
    return { status: 'ok', checks: { database: 'ok' } };
  }
}
