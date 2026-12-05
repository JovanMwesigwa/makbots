import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { Prisma } from '../generated/prisma/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import type { UpdateTeamChatDto } from './dto/team-chat.dto.js';

/** What find() loads: the chat and its conversation's state. */
const FOUND = {
  conversation: {
    select: {
      agentId: true,
      lastMessageAt: true,
      lastReadAt: true,
      answeringUntil: true,
      _count: { select: { messages: true } },
    },
  },
} satisfies Prisma.TeamChatInclude;
type FoundChat = Prisma.TeamChatGetPayload<{ include: typeof FOUND }>;

/** The agents' order everywhere (the sidebar's). */
const AGENT_ORDER = [
  { position: 'asc' as const },
  { createdAt: 'asc' as const },
];

/**
 * The user's group chat with the organisation's agents ("Team talk"): made
 * the first time it's opened, with every agent in it. Its conversation's
 * agent is the lead (the first member, in the agents' order), who answers
 * what names no one; renaming it or changing who's in it keeps who wrote
 * what.
 */
@Injectable()
export class TeamChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  /** The user's team chat in the organisation, made now if it's the first time. Null with no agents. */
  async get(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const found = await this.find(user.id, organisationId);
    if (found) return this.view(found);
    const agents = await this.prisma.agent.findMany({
      where: { organisationId },
      orderBy: AGENT_ORDER,
      select: { id: true },
    });
    if (agents.length === 0) return null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: {
            organisationId,
            userId: user.id,
            agentId: agents[0].id,
            title: 'Team talk',
          },
          select: { id: true },
        });
        await tx.teamChat.create({
          data: {
            organisationId,
            userId: user.id,
            conversationId: conversation.id,
            agentIds: agents.map((a) => a.id),
          },
        });
      });
    } catch (error) {
      // Opened twice at once: the other one made it.
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      )
        throw error;
    }
    return this.view((await this.find(user.id, organisationId))!);
  }

  /** Renames it, or changes who's in it (the lead follows the agents' order). */
  async update(
    user: PublicUser,
    organisationId: string,
    { name, agentIds }: UpdateTeamChatDto,
  ) {
    const chat = await this.find(user.id, organisationId);
    if (!chat) throw new NotFoundException('Team chat not found');
    let members: string[] | undefined;
    if (agentIds) {
      const agents = await this.prisma.agent.findMany({
        where: { organisationId, id: { in: agentIds } },
        orderBy: AGENT_ORDER,
        select: { id: true },
      });
      if (agents.length !== new Set(agentIds).size)
        throw new BadRequestException(
          'Only agents of this organisation can join.',
        );
      members = agents.map((a) => a.id);
    }
    await this.prisma.$transaction(async (tx) => {
      if (members && members[0] !== chat.conversation.agentId)
        await this.changeLead(
          tx,
          chat.conversationId,
          chat.conversation.agentId,
          members[0],
        );
      await tx.teamChat.update({
        where: { id: chat.id },
        data: {
          ...(name !== undefined && { name }),
          ...(members && { agentIds: members }),
        },
      });
      if (name !== undefined)
        await tx.conversation.update({
          where: { id: chat.conversationId },
          data: { title: name },
        });
    });
    return this.view((await this.find(user.id, organisationId))!);
  }

  /** A new agent joins the organisation's team chats. */
  async agentJoined(organisationId: string, agentId: string) {
    await this.prisma.teamChat.updateMany({
      where: { organisationId, NOT: { agentIds: { has: agentId } } },
      data: { agentIds: { push: agentId } },
    });
  }

  /**
   * An agent is being let go: it leaves every team chat, and where it led,
   * the next member leads (a chat it was alone in goes with it).
   */
  async agentLeaving(agentId: string) {
    const chats = await this.prisma.teamChat.findMany({
      where: { agentIds: { has: agentId } },
      select: {
        id: true,
        conversationId: true,
        agentIds: true,
        conversation: { select: { agentId: true } },
      },
    });
    for (const chat of chats) {
      const rest = chat.agentIds.filter((id) => id !== agentId);
      if (rest.length === 0) continue;
      const next = await this.prisma.agent.findFirst({
        where: { id: { in: rest } },
        orderBy: AGENT_ORDER,
        select: { id: true },
      });
      await this.prisma.$transaction(async (tx) => {
        if (next && chat.conversation.agentId === agentId)
          await this.changeLead(tx, chat.conversationId, agentId, next.id);
        await tx.teamChat.update({
          where: { id: chat.id },
          data: { agentIds: rest },
        });
      });
    }
  }

  /**
   * Another member leads: the replies the old lead wrote are marked as
   * theirs first (a lead's own replies don't name their writer).
   */
  private async changeLead(
    tx: Prisma.TransactionClient,
    conversationId: string,
    from: string,
    to: string,
  ) {
    await tx.$executeRaw`
      UPDATE messages
      SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('agentId', ${from}::text)
      WHERE conversation_id = ${conversationId}::uuid
        AND role = 'ASSISTANT'
        AND (metadata IS NULL OR metadata->>'agentId' IS NULL)`;
    await tx.conversation.update({
      where: { id: conversationId },
      data: { agentId: to },
    });
  }

  private find(userId: string, organisationId: string) {
    return this.prisma.teamChat.findUnique({
      where: { userId_organisationId: { userId, organisationId } },
      include: FOUND,
    });
  }

  private async view(chat: FoundChat) {
    // In the agents' order; any agent since let go is left out.
    const members = await this.prisma.agent.findMany({
      where: { id: { in: chat.agentIds } },
      orderBy: AGENT_ORDER,
      select: { id: true },
    });
    const { conversation: c } = chat;
    return {
      id: chat.id,
      name: chat.name,
      conversationId: chat.conversationId,
      /** Who answers what names no one. */
      leadId: c.agentId,
      agentIds: members.map((m) => m.id),
      /** A reply came since the user last looked. */
      unread:
        c._count.messages > 0 &&
        !c.answeringUntil &&
        c.lastMessageAt > c.lastReadAt,
    };
  }
}
