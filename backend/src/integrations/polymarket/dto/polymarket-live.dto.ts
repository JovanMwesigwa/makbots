import { IsString, MaxLength, MinLength } from 'class-validator';

/** POST /integrations/polymarket/account — the Builder API key the user made on polymarket.com. */
export class PolymarketConnectDto {
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  key!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(500)
  secret!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(500)
  passphrase!: string;
}
