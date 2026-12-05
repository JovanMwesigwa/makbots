import { Module } from '@nestjs/common';
import { MembersController } from './members.controller.js';
import { OrganisationPolicy } from './organisation.policy.js';
import { OrganisationsController } from './organisations.controller.js';
import { OrganisationsService } from './organisations.service.js';

@Module({
  controllers: [OrganisationsController, MembersController],
  providers: [OrganisationPolicy, OrganisationsService],
  exports: [OrganisationsService],
})
export class OrganisationsModule {}
