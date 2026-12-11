import { Module } from '@nestjs/common';
import { ConversationsModule } from '../../conversations/conversations.module.js';
import { ToolsModule } from '../../tools/tools.module.js';
import { UsersModule } from '../../users/users.module.js';
import { IntegrationsModule } from '../integrations.module.js';
import { SlackActions } from './slack.actions.js';
import { Slack } from './slack.client.js';
import { SlackTools } from './slack.tools.js';
import { SlackChatController } from './slack-chat.controller.js';
import { SlackChatService } from './slack-chat.service.js';

/**
 * Slack for agents: the Web API client, the agent functions (reading,
 * and posting once approved), and talking to an agent from Slack, all
 * through the user's own Slack app (their keys): messages in over Socket
 * Mode, replies out as they're written.
 */
@Module({
  imports: [IntegrationsModule, ToolsModule, ConversationsModule, UsersModule],
  controllers: [SlackChatController],
  providers: [Slack, SlackTools, SlackActions, SlackChatService],
  exports: [Slack],
})
export class SlackModule {}
