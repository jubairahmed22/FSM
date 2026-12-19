import { Module } from '@nestjs/common';
import { SweepsService } from './sweeps.service.js';

@Module({ providers: [SweepsService], exports: [SweepsService] })
export class SweepsModule {}
