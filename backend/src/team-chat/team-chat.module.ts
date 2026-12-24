import { Module } from '@nestjs/common';
import { TeamChatController } from './team-chat.controller.js';
import { TeamChatService } from './team-chat.service.js';

/** The user's group chat with the organisation's agents ("Team Trading"). */
@Module({
  controllers: [TeamChatController],
  providers: [TeamChatService],
  exports: [TeamChatService],
})
export class TeamChatModule {}
