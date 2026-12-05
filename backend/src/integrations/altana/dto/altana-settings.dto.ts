import { ArrayMaxSize, IsArray, IsIn } from 'class-validator';
import { BUILTIN_ASSETS, CHAIN_KEYS } from '../altana-network.js';

/** PUT /integrations/altana/settings — the chains and built-in tokens agents may use. */
export class AltanaSettingsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(CHAIN_KEYS, { each: true })
  chains!: string[];

  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(BUILTIN_ASSETS, { each: true })
  assets!: string[];
}
