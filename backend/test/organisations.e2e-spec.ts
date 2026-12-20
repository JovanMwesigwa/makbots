import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AuthorizationModule } from '@nestjs/authorization';
import type { User } from '../src/generated/prisma/client.js';
import { OrganisationRole } from '../src/generated/prisma/enums.js';
import { AgentsModule } from '../src/agents/agents.module.js';
import { AgentsService } from '../src/agents/agents.service.js';
import { OrganisationsModule } from '../src/organisations/organisations.module.js';
import { OrganisationsService } from '../src/organisations/organisations.service.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Runs against the database in DATABASE_URL; every row it creates is removed afterwards.
describe('Organisations roles', () => {
  let prisma: PrismaService;
  let organisations: OrganisationsService;
  let agentsService: AgentsService;
  let admin: User;
  let member: User;
  let outsider: User;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  const newUser = async (label: string, name?: string) => {
    const user = await prisma.user.create({
      data: { email: `${label}-${randomUUID()}@test.local`, name },
    });
    createdUserIds.push(user.id);
    return user;
  };
  const newOrg = async (owner: User) => {
    const org = await organisations.create(owner, {
      name: 'Acme',
      website: 'https://acme.test',
    });
    createdOrgIds.push(org.id);
    return org;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PrismaModule,
        AuthorizationModule.forRoot(),
        OrganisationsModule,
        AgentsModule,
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    organisations = moduleRef.get(OrganisationsService);
    agentsService = moduleRef.get(AgentsService);
    admin = await newUser('admin');
    member = await newUser('member');
    outsider = await newUser('outsider');
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  });

  it('makes the creator the ADMIN', async () => {
    const org = await newOrg(admin);
    const members = await organisations.listMembers(admin, org.id);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      role: OrganisationRole.ADMIN,
      user: { id: admin.id },
    });
  });

  it('creates the four-agent trading desk with every organisation', async () => {
    const maya = await newUser('maya', 'Maya');
    const org = await organisations.create(maya, { name: 'TeamShifts' });
    createdOrgIds.push(org.id);

    const agents = await agentsService.list(maya, org.id);
    expect(agents.map((a) => a.name)).toEqual(['mak', 'koko', 'boki', 'tiko']);
    expect(agents.map((a) => a.role)).toEqual([
      'Head trader',
      'Research analyst',
      'Risk manager',
      'Market scout',
    ]);
    expect(agents[0]).toMatchObject({
      role: 'Head trader',
      memory: '',
      createdById: maya.id,
      instructions: expect.stringMatching(
        /^You are the head trader on TeamShifts's desk.*\n\n.*Maya reads you on Telegram/s,
      ),
    });
    for (const agent of agents) {
      expect(agent.role).not.toBe('');
      expect(agent.tools.length).toBeGreaterThan(0);
      expect(agent.instructions).not.toContain('{{');
    }

    // Members see them; outsiders don't. Deleting the organisation deletes them.
    await expect(agentsService.list(outsider, org.id)).rejects.toMatchObject({
      reason: 'forbidden',
    });
    await organisations.delete(maya, org.id);
    expect(
      await prisma.agent.count({ where: { organisationId: org.id } }),
    ).toBe(0);
  });

  it('says "the founder" when the creator has no name', async () => {
    const org = await newOrg(admin);
    const [mak] = await agentsService.list(admin, org.id);
    expect(mak.instructions).toMatch(
      /^You are the head trader on Acme's desk.*\n\n.*The founder reads you/s,
    );
  });

  it('lets an admin add members, who can view but not edit or manage', async () => {
    const org = await newOrg(admin);
    await organisations.addMember(admin, org.id, member.email);

    await expect(organisations.findOne(member, org.id)).resolves.toMatchObject({
      id: org.id,
    });
    await expect(
      organisations.update(member, org.id, { name: 'X' }),
    ).rejects.toMatchObject({
      reason: 'forbidden',
      ability: 'update',
    });
    await expect(
      organisations.addMember(member, org.id, outsider.email),
    ).rejects.toMatchObject({
      reason: 'forbidden',
      ability: 'manageMembers',
    });
    await expect(
      organisations.update(admin, org.id, { about: 'We build bots' }),
    ).resolves.toMatchObject({
      about: 'We build bots',
    });
  });

  it('hides the organisation from non-members', async () => {
    const org = await newOrg(admin);
    await expect(organisations.findOne(outsider, org.id)).rejects.toMatchObject(
      { reason: 'forbidden' },
    );
  });

  it('answers 409 when adding an existing member', async () => {
    const org = await newOrg(admin);
    await organisations.addMember(admin, org.id, member.email);
    await expect(
      organisations.addMember(admin, org.id, member.email),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('never leaves an organisation without an admin', async () => {
    const org = await newOrg(admin);
    await expect(
      organisations.removeMember(admin, org.id, admin.id),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      organisations.changeMemberRole(
        admin,
        org.id,
        admin.id,
        OrganisationRole.MEMBER,
      ),
    ).rejects.toMatchObject({ status: 409 });

    await organisations.addMember(
      admin,
      org.id,
      member.email,
      OrganisationRole.ADMIN,
    );
    await organisations.removeMember(admin, org.id, admin.id); // now allowed: member is still admin
    await expect(organisations.findOne(admin, org.id)).rejects.toMatchObject({
      reason: 'forbidden',
    });
  });
});
