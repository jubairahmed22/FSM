import { Module } from '@nestjs/common';
import { RequestFormsController } from './request-forms.controller.js';
import { RequestFormsService } from './request-forms.service.js';

@Module({ controllers: [RequestFormsController], providers: [RequestFormsService] })
export class RequestFormsModule {}
