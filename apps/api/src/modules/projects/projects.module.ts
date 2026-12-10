import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller.js';
import { MarkupService } from './markup.service.js';
import { ProjectsService } from './projects.service.js';

@Module({ controllers: [ProjectsController], providers: [ProjectsService, MarkupService] })
export class ProjectsModule {}
