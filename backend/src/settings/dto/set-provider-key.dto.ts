import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

export class SetProviderKeyDto {
  @Trim()
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  @Matches(/^\S+$/, { message: 'apiKey must not contain spaces' })
  apiKey: string;
}
