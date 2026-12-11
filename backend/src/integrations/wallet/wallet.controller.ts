import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { ConnectWalletDto } from './dto/connect-wallet.dto.js';
import { Wallets } from './wallet.client.js';

/**
 * The user's Privy wallet: connecting it with their own Privy app's keys
 * (bring your own keys), and what's connected. Disconnecting is the shared
 * DELETE /integrations/privy.
 */
@Controller('integrations/wallet')
export class WalletController {
  constructor(private readonly wallets: Wallets) {}

  /** The connected wallet: its address, the Privy app, the networks. */
  @Get()
  @Can.Anyone()
  view(@CurrentUser() user: PublicUser) {
    return this.wallets.view(user.id);
  }

  /** Makes any wallets missing from the user's Privy app (chains added since they connected). */
  @Post('sync')
  @HttpCode(200)
  @Can.Anyone()
  sync(@CurrentUser() user: PublicUser) {
    return this.wallets.sync(user.id);
  }

  /** Connects (or reconnects) the user's Privy app, finding or making their wallet in it. */
  @Put('keys')
  @Can.Anyone()
  connect(@CurrentUser() user: PublicUser, @Body() body: ConnectWalletDto) {
    return this.wallets.connect(
      user.id,
      body.appId.trim(),
      body.appSecret.trim(),
    );
  }
}
