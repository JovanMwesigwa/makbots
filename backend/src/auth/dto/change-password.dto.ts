import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ChangePasswordDto {
  /** Required when the account has a password; one signing in only with Google sets its first without it. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  currentPassword?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(256)
  newPassword: string;
}
