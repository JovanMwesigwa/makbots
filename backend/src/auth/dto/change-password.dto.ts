import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  currentPassword: string;

  @IsString()
  @MinLength(8)
  @MaxLength(256)
  newPassword: string;
}
