import { Module } from '@nestjs/common';
import { ChangeOrdersController } from './change-orders.controller.js';
import { ChangeOrdersService } from './change-orders.service.js';
import { JobStatusesController } from './job-statuses.controller.js';
import { JobStatusesService } from './job-statuses.service.js';
import { JobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';
import { ReviewRequestsController } from './review-requests.controller.js';
import { ReviewRequestsService } from './review-requests.service.js';

@Module({
  controllers: [
    JobsController,
    ChangeOrdersController,
    JobStatusesController,
    ReviewRequestsController,
  ],
  providers: [JobsService, ChangeOrdersService, JobStatusesService, ReviewRequestsService],
})
export class JobsModule {}
