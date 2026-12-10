import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { ChecklistsController } from './checklists.controller.js';
import { ChecklistsService } from './checklists.service.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

@Module({
  imports: [ProjectsModule],
  controllers: [ChecklistsController, TasksController],
  providers: [ChecklistsService, TasksService],
})
export class ChecklistsModule {}
