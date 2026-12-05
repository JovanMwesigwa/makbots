import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { StartWalletDto } from './dto/start-wallet.dto.js';
import { Wallets } from './wallet.client.js';

/** The web app, where connecting sends the user back to. */
const appUrl = () => process.env.APP_URL ?? 'http://localhost:3001';

/**
 * Connecting the wallet: there's nothing to sign in to, so `start` makes
 * the user's wallet (or finds it again) and answers where to go next, as the
 * other apps' sign-in pages do: back to `returnTo`, connected.
 */
@Controller('integrations/wallet')
export class WalletController {
  constructor(private readonly wallets: Wallets) {}

  @Post('start')
  @Can.Anyone()
  @HttpCode(200)
  async start(@CurrentUser() user: PublicUser, @Body() body: StartWalletDto) {
    await this.wallets.open(user.id);
    const back = new URL(body.returnTo ?? '/apps', appUrl());
    back.searchParams.set('connected', 'wallet');
    return { url: back.toString() };
  }
}
