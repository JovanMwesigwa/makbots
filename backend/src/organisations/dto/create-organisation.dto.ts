import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../common/transforms/normalize.js';

/** http(s) only: no `javascript:` or `data:` links. */
export const HTTP_URL = {
  protocols: ['http', 'https'],
  require_protocol: true,
};

export class CreateOrganisationDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsUrl(HTTP_URL)
  @MaxLength(2048)
  logoUrl?: string | null;

  @IsOptional()
  @IsUrl(HTTP_URL)
  @MaxLength(2048)
  website?: string | null;

  /** About the organisation / instructions for it. */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(10_000)
  about?: string | null;
}
