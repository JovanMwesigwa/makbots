import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  Matches,
} from 'class-validator';

/** POST /integrations/altana/sessions/:id/granted — the passkey granted it on-chain. */
export class SessionGrantedDto {
  @IsOptional()
  @Matches(/^0x[0-9a-fA-F]{64}$/, {
    message: 'transactionHash must be a transaction hash',
  })
  transactionHash?: string;

  /** The chains it was granted on, when not all of them were. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsInt({ each: true })
  chainIds?: number[];
}
