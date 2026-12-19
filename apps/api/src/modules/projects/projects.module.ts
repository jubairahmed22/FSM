import { Module } from '@nestjs/common';
import { DocumentationController } from './documentation.controller.js';
import { DocumentationService } from './documentation.service.js';
import { ProjectsController } from './projects.controller.js';
import { MeasurementsController } from './measurements.controller.js';
import { MeasurementsService } from './measurements.service.js';
import { LibraryService } from './library.service.js';
import { MarkupService } from './markup.service.js';
import { ProjectsService } from './projects.service.js';
import { ProjectBoardsService } from './project-boards.service.js';
import { ProjectGroupsService } from './project-groups.service.js';
import { QrCodesService } from './qr-codes.service.js';
import { ShowcasesController } from './showcases.controller.js';
import { PortfolioService } from './portfolio.service.js';
import { ShowcasesService } from './showcases.service.js';
import { TextScansController } from './text-scans.controller.js';
import { TextScansService } from './text-scans.service.js';
import { AssetsModule } from '../assets/assets.module.js';

@Module({
  imports: [AssetsModule],
  controllers: [
    ProjectsController,
    DocumentationController,
    TextScansController,
    ShowcasesController,
    MeasurementsController,
  ],
  providers: [
    ProjectsService,
    MarkupService,
    LibraryService,
    QrCodesService,
    ProjectGroupsService,
    ProjectBoardsService,
    DocumentationService,
    TextScansService,
    ShowcasesService,
    PortfolioService,
    MeasurementsService,
  ],
  exports: [ProjectsService],
})
export class ProjectsModule {}
