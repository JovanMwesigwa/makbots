import { IsEmail, IsEnum, ValidateIf } from 'class-validator';
import { NormalizeEmail } from '../../common/transforms/normalize.js';
import { OrganisationRole } from '../../generated/prisma/enums.js';

export class AddMemberDto {
  /** Email of an already-registered user. */
  @NormalizeEmail()
  @IsEmail()
  email: string;

  /** MEMBER when left out. */
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(OrganisationRole)
  role: OrganisationRole = OrganisationRole.MEMBER;
}
