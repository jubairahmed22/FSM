import { Module } from '@nestjs/common';
import { InvitationsService } from './invitations.service.js';
import { MembersService } from './members.service.js';
import { RolesService } from './roles.service.js';
import { TeamController } from './team.controller.js';

@Module({
  controllers: [TeamController],
  providers: [InvitationsService, MembersService, RolesService],
})
export class TeamModule {}
