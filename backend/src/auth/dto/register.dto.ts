import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NormalizeEmail, Trim } from '../../common/transforms/normalize.js';

export class RegisterDto {
  @NormalizeEmail()
  @IsEmail()
  email: string;

  /** Length rules apply when a password is set, not at login, so older passwords keep working. */
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  password: string;

  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;
}
