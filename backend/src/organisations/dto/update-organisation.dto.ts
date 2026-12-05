import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';
import { HTTP_URL } from './create-organisation.dto.js';

/**
 * Any subset of the fields. Written out rather than PartialType(), whose
 * @IsOptional() would let `name: null` through to a required column.
 */
export class UpdateOrganisationDto {
  /** May be left out, but not set to null. */
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  /** null clears it. */
  @IsOptional()
  @IsUrl(HTTP_URL)
  @MaxLength(2048)
  logoUrl?: string | null;

  /** null clears it. */
  @IsOptional()
  @IsUrl(HTTP_URL)
  @MaxLength(2048)
  website?: string | null;

  /** null clears it. */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(10_000)
  about?: string | null;
}
