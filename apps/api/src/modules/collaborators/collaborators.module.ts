import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { CollaborationsService } from './collaborations.service.js';
import { CollaboratorsController } from './collaborators.controller.js';
import { CollaboratorsService } from './collaborators.service.js';

@Module({
  imports: [ProjectsModule],
  controllers: [CollaboratorsController],
  providers: [CollaboratorsService, CollaborationsService],
})
export class CollaboratorsModule {}
