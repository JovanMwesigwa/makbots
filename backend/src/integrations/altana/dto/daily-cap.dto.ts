import { Matches, NotEquals } from 'class-validator';

/** PUT /integrations/altana/cap — the most the wallet's key may spend in a day, of each token. */
export class DailyCapDto {
  @Matches(/^\d{1,12}(\.\d{1,6})?$/, {
    message: 'dailyCap must be an amount, like 100 or 25.5',
  })
  @NotEquals('0', { message: 'dailyCap must be above 0' })
  dailyCap!: string;
}
