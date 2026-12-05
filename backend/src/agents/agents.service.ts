import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { assertProviderModelPair } from '../ai/ai-providers.js';
import { Prisma } from '../generated/prisma/client.js';
import { ApprovalMode } from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TeamChatService } from '../team-chat/team-chat.service.js';
import type { PublicUser } from '../users/users.service.js';
import type { CreateAgentDto } from './dto/create-agent.dto.js';
import type { UpdateAgentDto } from './dto/update-agent.dto.js';

/**
 * An organisation's agents. Members may list and view them; only ADMINs may
 * create, change or delete them. Every query is scoped by organisation, so an
 * agent of another organisation is simply not found.
 */
@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly teamChat: TeamChatService,
  ) {}

  async list(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    return this.prisma.agent.findMany({
      where: { organisationId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(user: PublicUser, organisationId: string, agentId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organisationId },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    return agent;
  }

  /**
   * Whether the agent asks the user before acting (ASK, the default) or
   * just acts (ALWAYS_ALLOW): each member chooses for their own chats and
   * apps, so any member may set it. Sensitive actions always ask.
   */
  async approvalMode(
    user: PublicUser,
    organisationId: string,
    agentId: string,
  ) {
    await this.findOne(user, organisationId, agentId);
    const preference = await this.prisma.approvalPreference.findUnique({
      where: { userId_agentId: { userId: user.id, agentId } },
      select: { mode: true },
    });
    return { mode: preference?.mode ?? ApprovalMode.ASK };
  }

  async setApprovalMode(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    mode: ApprovalMode,
  ) {
    await this.findOne(user, organisationId, agentId);
    await this.prisma.approvalPreference.upsert({
      where: { userId_agentId: { userId: user.id, agentId } },
      create: { userId: user.id, agentId, mode },
      update: { mode },
    });
    return { mode };
  }

  /** Adds an agent at the end of the list. */
  async create(user: PublicUser, organisationId: string, data: CreateAgentDto) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageAgents',
      user,
      organisationId,
    );
    assertProviderModelPair(data.aiProvider, data.model, {
      provider: 'aiProvider',
      model: 'model',
    });
    const last = await this.prisma.agent.aggregate({
      where: { organisationId },
      _max: { position: true },
    });
    let agent;
    try {
      agent = await this.prisma.agent.create({
        data: {
          name: data.name,
          role: data.role,
          avatar: data.avatar,
          instructions: data.instructions,
          memory: data.memory,
          tools: data.tools,
          aiProvider: data.aiProvider,
          model: data.model,
          organisationId,
          createdById: user.id,
          position: (last._max.position ?? -1) + 1,
        },
      });
    } catch (error) {
      throw this.mapNameTaken(error);
    }
    // A new hire joins the team chats.
    await this.teamChat.agentJoined(organisationId, agent.id);
    return agent;
  }

  async update(
    user: PublicUser,
    organisationId: string,
    agentId: string,
    data: UpdateAgentDto,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageAgents',
      user,
      organisationId,
    );
    assertProviderModelPair(data.aiProvider, data.model, {
      provider: 'aiProvider',
      model: 'model',
    });
    try {
      // Conditional on the organisation, so an id from elsewhere changes nothing.
      const { count } = await this.prisma.agent.updateMany({
        where: { id: agentId, organisationId },
        data: {
          name: data.name,
          role: data.role,
          avatar: data.avatar,
          instructions: data.instructions,
          memory: data.memory,
          tools: data.tools,
          aiProvider: data.aiProvider,
          model: data.model,
          position: data.position,
        },
      });
      if (count === 0) throw new NotFoundException('Agent not found');
    } catch (error) {
      throw this.mapNameTaken(error);
    }
    return this.findOne(user, organisationId, agentId);
  }

  async delete(user: PublicUser, organisationId: string, agentId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageAgents',
      user,
      organisationId,
    );
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organisationId },
      select: { id: true },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    // Out of every team chat first: one it led goes on, led by the next.
    await this.teamChat.agentLeaving(agentId);
    const { count } = await this.prisma.agent.deleteMany({
      where: { id: agentId, organisationId },
    });
    if (count === 0) throw new NotFoundException('Agent not found');
  }

  private mapNameTaken(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException(
        'An agent with that name already exists in this organisation',
      );
    }
    return error;
  }
}
