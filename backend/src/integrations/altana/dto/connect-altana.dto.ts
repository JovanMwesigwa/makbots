import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  Matches,
} from 'class-validator';
import { CHAIN_KEYS } from '../altana-network.js';

/** POST /integrations/altana/wallet — the passkey wallet the user just made in their browser. */
export class ConnectAltanaDto {
  @Matches(/^0x[0-9a-fA-F]{40}$/, {
    message: 'address must be a wallet address',
  })
  address!: string;

  /** The chains it was made on. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(CHAIN_KEYS, { each: true })
  chains?: string[];

  /** The ones agents may use from the start (the user picked them). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(CHAIN_KEYS, { each: true })
  enabled?: string[];
}
