import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../users/users.service.js';
import { AgentActivityService } from './agent-activity.js';
import { ChatService } from './chat.service.js';
import { ConversationsService } from './conversations.service.js';
import { DecideApprovalDto } from './dto/decide-approval.dto.js';
import { RetryReplyDto, SendMessageDto } from './dto/send-message.dto.js';

/**
 * A user's chats with an agent. Members of the organisation may chat; each
 * conversation is private to the user who started it (checked in the services).
 */
@Controller('organisations/:organisationId/agents/:agentId/conversations')
@Can.Anyone()
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly chat: ChatService,
    private readonly activity: AgentActivityService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.conversations.list(user, organisationId, agentId);
  }

  @Get(':conversationId')
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.conversations.findOne(
      user,
      organisationId,
      agentId,
      conversationId,
    );
  }

  /** The user has seen it: its replies aren't unread any more (the sidebar's badge). */
  @Post(':conversationId/read')
  @HttpCode(204)
  async read(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    const marked = await this.conversations.markRead(
      user,
      organisationId,
      agentId,
      conversationId,
    );
    // The badge counts them all: one update covers every one marked.
    this.activity.changed(marked[0]);
  }

  @Delete(':conversationId')
  @HttpCode(204)
  async delete(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    await this.conversations.delete(
      user,
      organisationId,
      agentId,
      conversationId,
    );
  }

  /**
   * Sends a message: saves it with an empty reply and starts the agent on the
   * reply in the background. Answers at once (202) with both messages; the
   * reply arrives over Realtime (see realtime-token) and is saved as it's
   * written. The first message of a new id creates the conversation. 409
   * while the previous reply is still being written.
   */
  @Post(':conversationId/messages')
  @HttpCode(202)
  send(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() body: SendMessageDto,
  ) {
    return this.chat.send(
      user,
      organisationId,
      agentId,
      conversationId,
      body.text,
      body.timeZone,
    );
  }

  /** Writes the last reply again, when it failed or was stopped. */
  @Post(':conversationId/messages/:messageId/retry')
  @HttpCode(202)
  retry(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() body: RetryReplyDto,
  ) {
    return this.chat.retry(
      user,
      organisationId,
      agentId,
      conversationId,
      messageId,
      body.timeZone,
    );
  }

  /** Stops the reply being written; it's kept as far as it got. */
  @Post(':conversationId/stop')
  @HttpCode(204)
  async stop(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    await this.chat.stop(user, organisationId, agentId, conversationId);
  }

  /**
   * Approves, or turns down, something the agent asked to do. Only the
   * user the agent asked; some actions also need a role (changing an
   * agent's memory needs admin). 409 once decided.
   */
  @Post(':conversationId/approvals/:approvalId')
  decide(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
    @Body() body: DecideApprovalDto,
  ) {
    return this.chat.decide(
      user,
      organisationId,
      agentId,
      conversationId,
      approvalId,
      body,
    );
  }

  /** A token for the browser to watch this conversation's replies live (Inngest Realtime). */
  @Get(':conversationId/realtime-token')
  token(
    @CurrentUser() user: PublicUser,
    @Param('organisationId', ParseUUIDPipe) organisationId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.chat.token(user, organisationId, agentId, conversationId);
  }
}
