import {
  Body,
  Controller,
  Get,
  HttpCode,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/users.service.js';
import { SpendingLimitDto } from '../spending/dto/spending-limit.dto.js';
import { SpendingService } from '../spending/spending.service.js';
import { AddTokenDto } from './dto/add-token.dto.js';
import { AltanaSettingsDto } from './dto/altana-settings.dto.js';
import { ConnectAltanaDto } from './dto/connect-altana.dto.js';
import { DailyCapDto } from './dto/daily-cap.dto.js';
import { IdentityRegisteredDto } from './dto/identity-registered.dto.js';
import { SessionGrantedDto } from './dto/session-granted.dto.js';
import { AltanaWallets } from './altana.service.js';

/**
 * The signed-in user's Altana wallet. Their passkey never comes here: the
 * browser makes the wallet and grants or revokes agents' sessions with it,
 * and tells this API, which keeps the wallet's key.
 */
@Controller('integrations/altana')
@Can.Anyone()
export class AltanaController {
  constructor(
    private readonly wallets: AltanaWallets,
    private readonly spending: SpendingService,
  ) {}

  /** The agents with access to the wallet, and what each may spend. */
  @Get('spending')
  spendingList(@CurrentUser() user: PublicUser) {
    return this.spending.list(user.id, 'altana');
  }

  @Put('spending/:agentId')
  setSpending(
    @CurrentUser() user: PublicUser,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() body: SpendingLimitDto,
  ) {
    return this.spending.setLimit(
      user.id,
      agentId,
      'altana',
      body.limit || null,
    );
  }

  /** The passkey wallet the user made in their browser. */
  @Post('wallet')
  @HttpCode(200)
  connect(@CurrentUser() user: PublicUser, @Body() body: ConnectAltanaDto) {
    return this.wallets.connect(
      user.id,
      body.address,
      body.chains,
      body.enabled,
    );
  }

  /** Which chains and tokens agents may use. */
  @Get('settings')
  settings(@CurrentUser() user: PublicUser) {
    return this.wallets.settings(user.id);
  }

  @Put('settings')
  updateSettings(
    @CurrentUser() user: PublicUser,
    @Body() body: AltanaSettingsDto,
  ) {
    return this.wallets.updateSettings(user.id, body.chains, body.assets);
  }

  /** The most the wallet's key may spend in a day, on-chain. */
  @Put('cap')
  setDailyCap(@CurrentUser() user: PublicUser, @Body() body: DailyCapDto) {
    return this.wallets.setCaps(user.id, body.dailyCap, body.caps);
  }

  /** A token of the user's own, by its contract address. */
  @Post('tokens')
  @HttpCode(200)
  addToken(@CurrentUser() user: PublicUser, @Body() body: AddTokenDto) {
    return this.wallets.addToken(user.id, body.chain, body.address);
  }

  @Delete('tokens/:chain/:address')
  removeToken(
    @CurrentUser() user: PublicUser,
    @Param('chain') chain: string,
    @Param('address') address: string,
  ) {
    return this.wallets.removeToken(user.id, chain, address);
  }

  /** The wallet's key, and whether it needs the passkey (none yet, expired, or out of date). */
  @Get('key')
  key(@CurrentUser() user: PublicUser) {
    return this.wallets.keyState(user.id);
  }

  /** A new key for the wallet: what the browser grants with the passkey. The current one works until then. */
  @Post('key')
  startKey(@CurrentUser() user: PublicUser) {
    return this.wallets.startKey(user.id);
  }

  /** Granted with the passkey: agents act with it, and the key it replaces is retired. */
  @Post('key/:id/granted')
  @HttpCode(200)
  keyGranted(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SessionGrantedDto,
  ) {
    return this.wallets.keyGranted(
      user.id,
      id,
      body.transactionHash,
      body.chainIds,
    );
  }

  /** Where the wallet is listed as an agent (ERC-8004), on each network that has a registry. */
  @Get('identity')
  identity(@CurrentUser() user: PublicUser) {
    return this.wallets.identity(user.id);
  }

  /** The passkey registered the wallet as an agent on a network. */
  @Post('identity')
  @HttpCode(200)
  identityRegistered(
    @CurrentUser() user: PublicUser,
    @Body() body: IdentityRegisteredDto,
  ) {
    return this.wallets.identityRegistered(
      user.id,
      body.chain,
      body.agentId,
      body.transactionHash,
    );
  }

  /** Never granted, or revoked on-chain with the passkey: its secret is destroyed. */
  @Post('key/:id/revoked')
  @HttpCode(204)
  async keyRevoked(
    @CurrentUser() user: PublicUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.wallets.keyRevoked(user.id, id);
  }
}
