import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { Prisma } from '../generated/prisma/client.js';
import { OrganisationRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import { defaultAgentsFor } from '../agents/default-agents.js';
import { OrganisationPolicy } from './organisation.policy.js';

/** What the API shows of a membership. */
const memberSelect = {
  role: true,
  createdAt: true,
  user: { select: { id: true, email: true, name: true } },
} satisfies Prisma.MembershipSelect;

export interface OrganisationInput {
  name: string;
  logoUrl?: string | null;
  website?: string | null;
  about?: string | null;
}

/**
 * Every method checks the caller's role through OrganisationPolicy, so HTTP
 * handlers, jobs and tests all get the same rules.
 */
@Injectable()
export class OrganisationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  /**
   * Creates the organisation with the creator as its ADMIN and its default
   * agents (see DEFAULT_AGENTS), all in one write: an organisation never
   * exists without them.
   */
  async create(user: PublicUser, data: OrganisationInput) {
    await this.authorization.authorize(OrganisationPolicy, 'create', user);
    const agents = defaultAgentsFor(data.name, user.name).map(
      (agent, position) => ({
        ...agent,
        position,
        createdById: user.id,
      }),
    );
    return this.prisma.organisation.create({
      data: {
        ...data,
        members: { create: { userId: user.id, role: OrganisationRole.ADMIN } },
        agents: { createMany: { data: agents } },
        settings: { create: {} },
      },
    });
  }

  /** Organisations the user belongs to, each with the user's `role` in it. */
  async listForUser(user: PublicUser) {
    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.id },
      select: { role: true, organisation: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map(({ role, organisation }) => ({
      ...organisation,
      role,
    }));
  }

  async findOne(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const organisation = await this.prisma.organisation.findUnique({
      where: { id: organisationId },
    });
    if (!organisation) throw new NotFoundException();
    return organisation;
  }

  async update(
    user: PublicUser,
    organisationId: string,
    data: Partial<OrganisationInput>,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'update',
      user,
      organisationId,
    );
    return this.prisma.organisation.update({
      where: { id: organisationId },
      data,
    });
  }

  async delete(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'delete',
      user,
      organisationId,
    );
    await this.prisma.organisation.delete({ where: { id: organisationId } });
  }

  async listMembers(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    return this.prisma.membership.findMany({
      where: { organisationId },
      select: memberSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Adds a registered user, found by email (already lowercased). */
  async addMember(
    user: PublicUser,
    organisationId: string,
    email: string,
    role: OrganisationRole = OrganisationRole.MEMBER,
  ) {
    // Authorize first, so non-admins can't probe which emails are registered.
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageMembers',
      user,
      organisationId,
    );
    const member = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!member)
      throw new NotFoundException('No user is registered with that email');
    try {
      return await this.prisma.membership.create({
        data: { organisationId, userId: member.id, role },
        select: memberSelect,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('User is already a member');
      }
      throw error;
    }
  }

  /** ADMIN only. The last admin can't be demoted. */
  async changeMemberRole(
    user: PublicUser,
    organisationId: string,
    memberUserId: string,
    role: OrganisationRole,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageMembers',
      user,
      organisationId,
    );
    return this.withOrganisationLocked(organisationId, async (tx) => {
      if (role !== OrganisationRole.ADMIN) {
        await this.assertNotLastAdmin(tx, organisationId, memberUserId);
      } else {
        await this.requireMembership(tx, organisationId, memberUserId);
      }
      return tx.membership.update({
        where: {
          userId_organisationId: { userId: memberUserId, organisationId },
        },
        data: { role },
        select: memberSelect,
      });
    });
  }

  /** Admins may remove anyone; any member may leave. The last admin can't go. */
  async removeMember(
    user: PublicUser,
    organisationId: string,
    memberUserId: string,
  ) {
    const ability = memberUserId === user.id ? 'view' : 'manageMembers';
    await this.authorization.authorize(
      OrganisationPolicy,
      ability,
      user,
      organisationId,
    );
    await this.withOrganisationLocked(organisationId, async (tx) => {
      await this.assertNotLastAdmin(tx, organisationId, memberUserId);
      await tx.membership.delete({
        where: {
          userId_organisationId: { userId: memberUserId, organisationId },
        },
      });
    });
  }

  /**
   * Runs `fn` in a transaction holding a lock on the organisation row, so two
   * concurrent demotions/removals can't both pass the last-admin check.
   */
  private withOrganisationLocked<T>(
    organisationId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM organisations WHERE id = ${organisationId}::uuid FOR UPDATE`;
      return fn(tx);
    });
  }

  private async requireMembership(
    tx: Prisma.TransactionClient,
    organisationId: string,
    memberUserId: string,
  ) {
    const membership = await tx.membership.findUnique({
      where: {
        userId_organisationId: { userId: memberUserId, organisationId },
      },
      select: { role: true },
    });
    if (!membership) throw new NotFoundException('Membership not found');
    return membership;
  }

  private async assertNotLastAdmin(
    tx: Prisma.TransactionClient,
    organisationId: string,
    memberUserId: string,
  ): Promise<void> {
    const membership = await this.requireMembership(
      tx,
      organisationId,
      memberUserId,
    );
    if (membership.role !== OrganisationRole.ADMIN) return;
    const admins = await tx.membership.count({
      where: { organisationId, role: OrganisationRole.ADMIN },
    });
    if (admins <= 1) {
      throw new ConflictException(
        'An organisation must keep at least one admin',
      );
    }
  }
}
