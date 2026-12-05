import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { UsersModule } from '../users/users.module.js';
import { TelegramApi } from './telegram.api.js';
import {
  TelegramController,
  TelegramWebhookController,
} from './telegram.controller.js';
import { TelegramService } from './telegram.service.js';

/**
 * Talking to an agent on Telegram, with the user's own bot: set up in the
 * Telegram app's page, messages in by webhook (or polling, on a laptop),
 * replies out as they're written (ReplyOutlets).
 */
@Module({
  imports: [ConversationsModule, UsersModule],
  controllers: [TelegramController, TelegramWebhookController],
  providers: [TelegramApi, TelegramService],
})
export class TelegramModule {}
