import { Module } from '@nestjs/common';
import { DocumentationController } from './documentation.controller.js';
import { DocumentationService } from './documentation.service.js';
import { ProjectsController } from './projects.controller.js';
import { LibraryService } from './library.service.js';
import { MarkupService } from './markup.service.js';
import { ProjectsService } from './projects.service.js';
import { ProjectBoardsService } from './project-boards.service.js';
import { ProjectGroupsService } from './project-groups.service.js';
import { QrCodesService } from './qr-codes.service.js';

@Module({
  controllers: [ProjectsController, DocumentationController],
  providers: [
    ProjectsService,
    MarkupService,
    LibraryService,
    QrCodesService,
    ProjectGroupsService,
    ProjectBoardsService,
    DocumentationService,
  ],
  exports: [ProjectsService],
})
export class ProjectsModule {}
