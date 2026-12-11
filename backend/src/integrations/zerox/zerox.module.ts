import { Module } from '@nestjs/common';
import { ToolsModule } from '../../tools/tools.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { DappWalletsModule } from '../wallets/dapp-wallets.module.js';
import { ZeroXActions } from './zerox.actions.js';
import { ZeroXApi } from './zerox.api.js';
import { ZeroX } from './zerox.service.js';
import { ZeroXTools } from './zerox.tools.js';

/** 0x swaps on Ethereum and Base, from the user's Privy and Altana wallets (zerox.integration.ts). */
@Module({
  imports: [IntegrationsModule, ToolsModule, DappWalletsModule],
  providers: [ZeroXApi, ZeroX, ZeroXTools, ZeroXActions],
})
export class ZeroXModule {}
