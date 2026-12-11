import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * PUT /integrations/wallet/keys — the user's own Privy app: its app ID and
 * app secret, from the Privy dashboard (bring your own keys).
 */
export class ConnectWalletDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/, {
    message: "That doesn't look like a Privy app ID.",
  })
  appId!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(300)
  @Matches(/^\S+$/, { message: "That doesn't look like a Privy app secret." })
  appSecret!: string;
}
