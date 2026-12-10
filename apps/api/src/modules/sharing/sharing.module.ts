import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { SharingController } from './sharing.controller.js';
import { SharingService } from './sharing.service.js';

@Module({
  imports: [ProjectsModule, ReportsModule],
  controllers: [SharingController],
  providers: [SharingService],
})
export class SharingModule {}
