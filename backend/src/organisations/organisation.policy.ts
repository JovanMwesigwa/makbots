import { Policy } from '@nestjs/authorization';
import { OrganisationRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';

/**
 * Who may do what in an organisation, based on the caller's membership role.
 *
 * Abilities take the organisation id, so they work both on routes
 * (`@Can(OrganisationPolicy, 'update', (ctx) => [ctx.switchToHttp().getRequest().params.id])`)
 * and in services (`authorization.authorize(OrganisationPolicy, 'update', user, id)`).
 * The role is read from the database on every check, so a demotion takes effect at once.
 */
@Policy()
export class OrganisationPolicy {
  constructor(private readonly prisma: PrismaService) {}

  /** Any signed-in user may create an organisation (and becomes its ADMIN). */
  create(user: PublicUser | null): boolean {
    return !!user;
  }

  /** Members and admins may see the organisation and its members. */
  async view(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) !== null;
  }

  /** Only admins may edit the name, logo, website and about. */
  async update(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) === OrganisationRole.ADMIN;
  }

  /** Only admins may add, remove or change the role of members. */
  async manageMembers(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) === OrganisationRole.ADMIN;
  }

  /** Only admins may create, edit or delete the organisation's agents. */
  async manageAgents(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) === OrganisationRole.ADMIN;
  }

  /** Only admins may change app settings and AI provider keys. */
  async manageSettings(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) === OrganisationRole.ADMIN;
  }

  /** Only admins may delete the organisation. */
  async delete(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<boolean> {
    return (await this.roleOf(user, organisationId)) === OrganisationRole.ADMIN;
  }

  private async roleOf(
    user: PublicUser | null,
    organisationId: string,
  ): Promise<OrganisationRole | null> {
    if (!user) return null;
    const membership = await this.prisma.membership.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }
}
