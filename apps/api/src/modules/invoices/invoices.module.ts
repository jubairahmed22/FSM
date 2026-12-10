import { Module } from '@nestjs/common';
import { InvoiceSharingService } from './invoice-sharing.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

@Module({ controllers: [InvoicesController], providers: [InvoicesService, InvoiceSharingService] })
export class InvoicesModule {}
