import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { PriceBooksController } from './price-books.controller.js';
import { PriceBooksService } from './price-books.service.js';

@Module({
  controllers: [CatalogController, PriceBooksController],
  providers: [CatalogService, PriceBooksService],
  exports: [CatalogService],
})
export class CatalogModule {}
