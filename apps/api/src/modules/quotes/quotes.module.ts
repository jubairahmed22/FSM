import { Module } from '@nestjs/common';
import { QuotesController } from './quotes.controller.js';
import { QuoteSharingService } from './quote-sharing.service.js';
import { QuotesService } from './quotes.service.js';

@Module({ controllers: [QuotesController], providers: [QuotesService, QuoteSharingService] })
export class QuotesModule {}
