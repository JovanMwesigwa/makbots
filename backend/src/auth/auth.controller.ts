import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { UsersService, type PublicUser } from '../users/users.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { DeleteAccountDto } from './dto/delete-account.dto.js';
import { DesktopHandoffDto, DesktopSignInDto } from './dto/desktop.dto.js';
import { GoogleSignInDto, GoogleStartDto } from './dto/google.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { UpdateMeDto } from './dto/update-me.dto.js';
import { AuthService } from './auth.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  @Post('register')
  @Public()
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  login(@Body() body: LoginDto) {
    return this.auth.login(body);
  }

  /** Google's sign-in page (the web app redirects the browser there). */
  @Post('google/start')
  @Public()
  @HttpCode(200)
  googleStart(@Body() body: GoogleStartDto) {
    return this.auth.googleUrl(body.state, body.codeChallenge);
  }

  /** Finishes "Sign in with Google": the same answer as login. */
  @Post('google')
  @Public()
  @HttpCode(200)
  google(@Body() body: GoogleSignInDto) {
    return this.auth.googleSignIn(body.code, body.codeVerifier);
  }

  /**
   * The browser, signed in, handing its account to the desktop app: a
   * one-time code the app redeems at POST auth/desktop with its secret.
   */
  @Post('desktop/handoff')
  @Can.Anyone()
  @HttpCode(200)
  async desktopHandoff(
    @CurrentUser() user: PublicUser,
    @Body() body: DesktopHandoffDto,
  ) {
    return { code: await this.auth.desktopHandoff(user.id, body.challenge) };
  }

  /** The desktop app finishing a sign-in done in the browser: the same answer as login. */
  @Post('desktop')
  @Public()
  @HttpCode(200)
  desktop(@Body() body: DesktopSignInDto) {
    return this.auth.redeemDesktop(body.code, body.verifier);
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  refresh(@Body() body: RefreshTokenDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(@Body() body: RefreshTokenDto) {
    await this.auth.logout(body.refreshToken);
  }

  @Get('me')
  @Can.Anyone()
  me(@CurrentUser() user: PublicUser) {
    return this.auth.me(user);
  }

  @Patch('me')
  @Can.Anyone()
  async updateMe(@CurrentUser() user: PublicUser, @Body() body: UpdateMeDto) {
    return this.auth.me(await this.users.update(user.id, body));
  }

  @Post('me/password')
  @Can.Anyone()
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: PublicUser,
    @Body() body: ChangePasswordDto,
  ) {
    await this.auth.changePassword(user, body);
  }

  @Delete('me')
  @Can.Anyone()
  @HttpCode(204)
  async deleteMe(
    @CurrentUser() user: PublicUser,
    @Body() body: DeleteAccountDto,
  ) {
    await this.auth.deleteAccount(user, body.password);
  }
}
