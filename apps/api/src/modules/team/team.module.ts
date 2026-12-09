import { Module } from '@nestjs/common';
import { InvitationsService } from './invitations.service.js';
import { TeamController } from './team.controller.js';

@Module({ controllers: [TeamController], providers: [InvitationsService] })
export class TeamModule {}
