import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { UsersModule } from '../users/users.module.js';
import { PlaybookTools } from './playbook.tools.js';
import { PlaybookQueue } from './playbook-queue.js';
import { PlaybookRunFunction } from './playbook-run.function.js';
import { PlaybooksController } from './playbooks.controller.js';
import { PlaybooksService } from './playbooks.service.js';
import { PriceFeeds } from './price-feeds.js';

/**
 * Playbooks: ready-made strategies given to agents, run by the
 * `playbook-run` Inngest function (PlaybookRunFunction, served by main.ts).
 */
@Module({
  imports: [ConversationsModule, UsersModule, IntegrationsModule],
  controllers: [PlaybooksController],
  providers: [
    PlaybooksService,
    PlaybookQueue,
    PlaybookRunFunction,
    PriceFeeds,
    PlaybookTools,
  ],
  exports: [PlaybookRunFunction],
})
export class PlaybooksModule {}
