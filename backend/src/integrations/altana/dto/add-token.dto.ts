import { IsIn, Matches } from 'class-validator';
import { CHAIN_KEYS } from '../altana-network.js';

/** POST /integrations/altana/tokens — a token of the user's own, by its contract address. */
export class AddTokenDto {
  @IsIn(CHAIN_KEYS)
  chain!: string;

  @Matches(/^0x[0-9a-fA-F]{40}$/, {
    message: 'address must be a token contract address',
  })
  address!: string;
}
