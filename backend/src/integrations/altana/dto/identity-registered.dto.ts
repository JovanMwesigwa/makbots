import { IsIn, IsOptional, Matches } from 'class-validator';
import { CHAIN_KEYS } from '../altana-network.js';

/** POST /integrations/altana/identity — the passkey registered the wallet as an agent (ERC-8004). */
export class IdentityRegisteredDto {
  @IsIn(CHAIN_KEYS)
  chain!: string;

  /** The agent's number in the network's registry. */
  @Matches(/^\d{1,78}$/, { message: 'agentId must be a number' })
  agentId!: string;

  @IsOptional()
  @Matches(/^0x[0-9a-fA-F]{64}$/, {
    message: 'transactionHash must be a transaction hash',
  })
  transactionHash?: string;
}
