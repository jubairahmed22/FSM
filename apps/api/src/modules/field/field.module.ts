import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { FieldController } from './field.controller.js';
import { FieldService } from './field.service.js';

@Module({ imports: [ProjectsModule], controllers: [FieldController], providers: [FieldService] })
export class FieldModule {}
