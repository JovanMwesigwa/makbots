import { IsEnum } from 'class-validator';
import { ApprovalMode } from '../../generated/prisma/enums.js';

/** Whether the agent asks before acting, for the user setting it. */
export class ApprovalModeDto {
  @IsEnum(ApprovalMode, { message: 'mode must be ASK or ALWAYS_ALLOW' })
  mode!: ApprovalMode;
}
