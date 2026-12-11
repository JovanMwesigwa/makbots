import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { ActivityController } from './activity.controller.js';
import { AgentActivityService } from './agent-activity.js';
import { AgentReplyFunction } from './agent-reply.function.js';
import { AgentReplyService } from './agent-reply.service.js';
import { AgentTasks } from './agent-tasks.js';
import { ChatQueue } from './chat-queue.js';
import { ChatRealtime } from './chat-realtime.js';
import { Notifiers } from './notifiers.js';
import { ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { ReplyOutlets } from './reply-outlets.js';
import { ReplyRunner } from './reply-runner.js';

/**
 * Chats with agents: conversations, their messages, and replies written in
 * the background by the `agent-reply` Inngest function (AgentReplyFunction,
 * served by main.ts) and watched live over Inngest Realtime.
 */
@Module({
  imports: [AiModule, ToolsModule, IntegrationsModule],
  controllers: [ConversationsController, ActivityController],
  providers: [
    AgentActivityService,
    AgentTasks,
    ConversationsService,
    ChatService,
    AgentReplyService,
    AgentReplyFunction,
    ChatQueue,
    ChatRealtime,
    Notifiers,
    ReplyRunner,
    ReplyOutlets,
  ],
  exports: [
    AgentReplyFunction,
    ChatRealtime,
    Notifiers,
    ChatService,
    ConversationsService,
    ReplyOutlets,
  ],
})
export class ConversationsModule {}
