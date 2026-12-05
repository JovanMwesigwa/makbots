import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  Matches,
  ValidateNested,
} from 'class-validator';

const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;
const message = 'dailyCap must be an amount, like 100 or 25.5';

/** One token's daily cap, by its symbol. */
export class TokenCapDto {
  @Matches(/^[A-Za-z0-9.$₮-]{1,20}$/, {
    message: 'symbol must be a token symbol',
  })
  symbol!: string;

  @Matches(AMOUNT, { message })
  dailyCap!: string;
}

/** PUT /integrations/altana/cap — the most the wallet's key may spend in a day: each token's, and any other's. */
export class DailyCapDto {
  /** For a token without its own. */
  @Matches(AMOUNT, { message })
  dailyCap!: string;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TokenCapDto)
  caps!: TokenCapDto[];
}
