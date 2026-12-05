import { IsEnum } from 'class-validator';
import { OrganisationRole } from '../../generated/prisma/enums.js';

export class ChangeMemberRoleDto {
  @IsEnum(OrganisationRole)
  role: OrganisationRole;
}
