import { IsOptional, Matches, MaxLength, ValidateIf } from 'class-validator';

/** PUT /integrations/altana/spending/:agentId — the most it may send in a payment; empty or null: no limit. */
export class SpendingLimitDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @MaxLength(40)
  @Matches(/^\d+(\.\d{1,18})?$/, {
    message: 'limit must be an amount, like 10 or 2.50',
  })
  limit?: string | null;
}
