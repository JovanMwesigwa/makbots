import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { Prisma } from '../generated/prisma/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import type {
  CreateTeamChatDto,
  UpdateTeamChatDto,
} from './dto/team-chat.dto.js';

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
 * The user's group chats with the organisation's agents: the first ("Team
 * talk") made the first time they're listed, with every agent in it; more
 * made by the user, with the agents they pick. Its conversation's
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

  /**
   * The user's group chats in the organisation, oldest first. The first is
   * made the first time (every agent in it); none with no agents, and not
   * again once they've had one (they may have deleted it).
   */
  async list(user: PublicUser, organisationId: string) {
    await this.allowed(user, organisationId);
    let chats = await this.findAll(user.id, organisationId);
    const made = await this.prisma.membership.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
      select: { teamChatMade: true },
    });
    if (!chats.length && !made?.teamChatMade) {
      const agents = await this.agentsOf(organisationId);
      if (!agents.length) return [];
      await this.prisma.$transaction(async (tx) => {
        // Opened twice at once: one makes it, the other finds it.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`team-chat:${user.id}:${organisationId}`}))`;
        const made = await tx.teamChat.count({
          where: { userId: user.id, organisationId },
        });
        if (!made)
          await this.make(tx, user.id, organisationId, 'Team Trading', agents);
        await tx.membership.updateMany({
          where: { userId: user.id, organisationId },
          data: { teamChatMade: true },
        });
      });
      chats = await this.findAll(user.id, organisationId);
    }
    return Promise.all(chats.map((c) => this.view(c)));
  }

  /** One of the user's group chats. */
  async get(user: PublicUser, organisationId: string, teamChatId: string) {
    await this.allowed(user, organisationId);
    return this.view(await this.findOne(user.id, organisationId, teamChatId));
  }

  /** A new group chat: its name, and the agents in it (the first, in the agents' order, leads). */
  async create(
    user: PublicUser,
    organisationId: string,
    { name, agentIds }: CreateTeamChatDto,
  ) {
    await this.allowed(user, organisationId);
    const members = await this.membersOf(organisationId, agentIds);
    const id = await this.prisma.$transaction((tx) =>
      this.make(tx, user.id, organisationId, name, members),
    );
    return this.view(await this.findOne(user.id, organisationId, id));
  }

  /** Renames it, or changes who's in it (the lead follows the agents' order). */
  async update(
    user: PublicUser,
    organisationId: string,
    teamChatId: string,
    { name, agentIds }: UpdateTeamChatDto,
  ) {
    await this.allowed(user, organisationId);
    const chat = await this.findOne(user.id, organisationId, teamChatId);
    const members = agentIds
      ? (await this.membersOf(organisationId, agentIds)).map((a) => a.id)
      : undefined;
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
    return this.view(await this.findOne(user.id, organisationId, teamChatId));
  }

  /**
   * Deletes the group chat: its conversation goes, and with it its messages
   * and trading sessions. Not while a session runs (its positions must be
   * closed first) or while the team is writing a reply. It's taken off the
   * user's pins and sidebar order too.
   */
  async remove(user: PublicUser, organisationId: string, teamChatId: string) {
    await this.allowed(user, organisationId);
    const chat = await this.findOne(user.id, organisationId, teamChatId);
    const running = await this.prisma.tradingSession.count({
      where: {
        conversationId: chat.conversationId,
        status: { not: 'ended' },
      },
    });
    if (running)
      throw new ConflictException(
        'A trading session is running in this group: stop it first.',
      );
    const busy = await this.prisma.conversation.findUnique({
      where: { id: chat.conversationId },
      select: { runningSince: true },
    });
    if (busy?.runningSince)
      throw new ConflictException(
        'The team is replying: try again once it has finished.',
      );
    await this.prisma.$transaction(async (tx) => {
      const me = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { pinnedChats: true, chatOrder: true },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          pinnedChats: me.pinnedChats.filter((id) => id !== chat.id),
          chatOrder: me.chatOrder.filter((id) => id !== chat.id),
        },
      });
      await tx.conversation.delete({ where: { id: chat.conversationId } });
    });
  }

  /**
   * A new agent joins each user's first group chat (the one made for them
   * with everyone): the groups they made keep the members they picked.
   */
  async agentJoined(organisationId: string, agentId: string) {
    const chats = await this.prisma.teamChat.findMany({
      where: { organisationId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, userId: true },
    });
    const firsts = new Map<string, string>();
    for (const c of chats)
      if (!firsts.has(c.userId)) firsts.set(c.userId, c.id);
    await this.prisma.teamChat.updateMany({
      where: {
        id: { in: [...firsts.values()] },
        NOT: { agentIds: { has: agentId } },
      },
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

  private allowed(user: PublicUser, organisationId: string) {
    return this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
  }

  private agentsOf(organisationId: string) {
    return this.prisma.agent.findMany({
      where: { organisationId },
      orderBy: AGENT_ORDER,
      select: { id: true },
    });
  }

  /** The agents picked, in the agents' order: all of them this organisation's. */
  private async membersOf(organisationId: string, agentIds: string[]) {
    const agents = await this.prisma.agent.findMany({
      where: { organisationId, id: { in: agentIds } },
      orderBy: AGENT_ORDER,
      select: { id: true },
    });
    if (!agents.length || agents.length !== new Set(agentIds).size)
      throw new BadRequestException(
        'Only agents of this organisation can join.',
      );
    return agents;
  }

  /** A group chat and its conversation, led by the first member. */
  private async make(
    tx: Prisma.TransactionClient,
    userId: string,
    organisationId: string,
    name: string,
    members: { id: string }[],
  ) {
    const conversation = await tx.conversation.create({
      data: { organisationId, userId, agentId: members[0].id, title: name },
      select: { id: true },
    });
    const chat = await tx.teamChat.create({
      data: {
        organisationId,
        userId,
        name,
        conversationId: conversation.id,
        agentIds: members.map((a) => a.id),
      },
      select: { id: true },
    });
    return chat.id;
  }

  private findAll(userId: string, organisationId: string) {
    return this.prisma.teamChat.findMany({
      where: { userId, organisationId },
      orderBy: { createdAt: 'asc' },
      include: FOUND,
    });
  }

  private async findOne(
    userId: string,
    organisationId: string,
    teamChatId: string,
  ) {
    const chat = await this.prisma.teamChat.findFirst({
      where: { id: teamChatId, userId, organisationId },
      include: FOUND,
    });
    if (!chat) throw new NotFoundException('Group chat not found');
    return chat;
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
