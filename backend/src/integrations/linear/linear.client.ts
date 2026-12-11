import { Injectable } from '@nestjs/common';
import {
  ConnectionsService,
  NotConnectedError,
} from '../connections/connections.service.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { LINEAR_API } from './linear-oauth.js';

const TIMEOUT_MS = 15_000;
/** Issue descriptions and comments, at most. */
const BODY_CHARS = 4_000;

const clip = (text: string | null | undefined, max = BODY_CHARS) => {
  if (!text) return undefined;
  return text.length > max
    ? `${text.slice(0, max)}\n… (cut: ${text.length - max} more characters)`
    : text;
};

/** Linear's priorities, by number. */
export const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** What's changed on an issue: names as people say them, found in Linear. */
export type IssueChanges = {
  title?: string;
  description?: string;
  /** A workflow state's name, e.g. "In Progress". */
  status?: string;
  /** A person's name or email, "me", or "none" to unassign. */
  assignee?: string;
  priority?: Priority;
  /** A project's name. */
  project?: string;
};

const ISSUE_FIELDS = `
  identifier title url priority priorityLabel updatedAt
  state { name type }
  assignee { name }
  team { key }
  project { name }
`;

interface IssueRow {
  identifier: string;
  title: string;
  url: string;
  priorityLabel: string;
  updatedAt: string;
  state?: { name: string; type: string } | null;
  assignee?: { name: string } | null;
  team?: { key: string } | null;
  project?: { name: string } | null;
}

const issueOf = (i: IssueRow) => ({
  id: i.identifier,
  title: i.title,
  status: i.state?.name,
  assignee: i.assignee?.name,
  priority: i.priorityLabel,
  team: i.team?.key,
  project: i.project?.name,
  updated: i.updatedAt,
  url: i.url,
});

/** "ENG-123" (an issue's id as people use it). */
export const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/;

/**
 * Linear's GraphQL API with the user's token (ConnectionsService), as them.
 * Answers are trimmed to what an agent needs; names (teams, people,
 * statuses, projects) are looked up so agents can use the words people use.
 */
@Injectable()
export class Linear {
  constructor(private readonly connections: ConnectionsService) {}

  async teams(userId: string, signal?: AbortSignal) {
    const { teams } = await this.call<{
      teams: { nodes: { id: string; key: string; name: string }[] };
    }>(userId, `{ teams(first: 100) { nodes { id key name } } }`, {}, signal);
    return { teams: teams.nodes.map((t) => ({ key: t.key, name: t.name })) };
  }

  /** Issues by words, or the latest by filters (team, status kind, mine). */
  async search(
    userId: string,
    q: {
      query?: string;
      team?: string;
      status?: 'open' | 'done' | 'any';
      mine?: boolean;
      limit?: number;
    },
    signal?: AbortSignal,
  ) {
    const filter: Record<string, unknown> = {};
    if (q.team) filter.team = { key: { eqIgnoreCase: q.team.trim() } };
    if (q.mine) filter.assignee = { isMe: { eq: true } };
    if ((q.status ?? 'open') === 'open')
      filter.state = { type: { nin: ['completed', 'canceled'] } };
    else if (q.status === 'done')
      filter.state = { type: { in: ['completed', 'canceled'] } };
    const first = Math.min(Math.max(q.limit ?? 20, 1), 50);
    const term = q.query?.trim();
    const nodes = term
      ? (
          await this.call<{ searchIssues: { nodes: IssueRow[] } }>(
            userId,
            `query($term: String!, $filter: IssueFilter, $first: Int) {
              searchIssues(term: $term, filter: $filter, first: $first) { nodes { ${ISSUE_FIELDS} } }
            }`,
            { term, filter, first },
            signal,
          )
        ).searchIssues.nodes
      : (
          await this.call<{ issues: { nodes: IssueRow[] } }>(
            userId,
            `query($filter: IssueFilter, $first: Int) {
              issues(filter: $filter, first: $first, orderBy: updatedAt) { nodes { ${ISSUE_FIELDS} } }
            }`,
            { filter, first },
            signal,
          )
        ).issues.nodes;
    return { issues: nodes.map(issueOf) };
  }

  /** One issue, with its description, labels and latest comments. */
  async issue(userId: string, id: string, signal?: AbortSignal) {
    const { issue } = await this.call<{
      issue:
        | (IssueRow & {
            description?: string | null;
            createdAt: string;
            dueDate?: string | null;
            creator?: { name: string } | null;
            cycle?: { number: number; name?: string | null } | null;
            labels: { nodes: { name: string }[] };
            comments: {
              nodes: {
                body: string;
                createdAt: string;
                user?: { name: string } | null;
              }[];
            };
          })
        | null;
    }>(
      userId,
      `query($id: String!) {
        issue(id: $id) {
          ${ISSUE_FIELDS}
          description createdAt dueDate
          creator { name }
          cycle { number name }
          labels { nodes { name } }
          comments(first: 20) { nodes { body createdAt user { name } } }
        }
      }`,
      { id: issueId(id) },
      signal,
    );
    if (!issue) throw new ToolInputError(`There's no issue ${id}.`);
    return {
      ...issueOf(issue),
      created: issue.createdAt,
      createdBy: issue.creator?.name,
      due: issue.dueDate ?? undefined,
      cycle: issue.cycle
        ? (issue.cycle.name ?? `Cycle ${issue.cycle.number}`)
        : undefined,
      labels: issue.labels.nodes.map((l) => l.name),
      description: clip(issue.description),
      comments: issue.comments.nodes
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((c) => ({
          by: c.user?.name,
          at: c.createdAt,
          text: clip(c.body, 1_500),
        })),
    };
  }

  async projects(userId: string, signal?: AbortSignal) {
    const { projects } = await this.call<{
      projects: {
        nodes: {
          name: string;
          state: string;
          progress: number;
          targetDate?: string | null;
          url: string;
          lead?: { name: string } | null;
          teams: { nodes: { key: string }[] };
        }[];
      };
    }>(
      userId,
      `{ projects(first: 50, orderBy: updatedAt) { nodes {
        name state progress targetDate url lead { name } teams { nodes { key } }
      } } }`,
      {},
      signal,
    );
    return {
      projects: projects.nodes.map((p) => ({
        name: p.name,
        state: p.state,
        progress: `${Math.round(p.progress * 100)}%`,
        target: p.targetDate ?? undefined,
        lead: p.lead?.name,
        teams: p.teams.nodes.map((t) => t.key),
        url: p.url,
      })),
    };
  }

  /** Current and upcoming cycles, with how far along each is. */
  async cycles(userId: string, team?: string, signal?: AbortSignal) {
    const filter: Record<string, unknown> = {
      endsAt: { gt: new Date().toISOString() },
    };
    if (team) filter.team = { key: { eqIgnoreCase: team.trim() } };
    const { cycles } = await this.call<{
      cycles: {
        nodes: {
          number: number;
          name?: string | null;
          startsAt: string;
          endsAt: string;
          progress: number;
          isActive: boolean;
          team: { key: string };
        }[];
      };
    }>(
      userId,
      `query($filter: CycleFilter) { cycles(first: 20, filter: $filter) { nodes {
        number name startsAt endsAt progress isActive team { key }
      } } }`,
      { filter },
      signal,
    );
    return {
      cycles: cycles.nodes
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .map((c) => ({
          team: c.team.key,
          cycle: c.name ?? `Cycle ${c.number}`,
          starts: c.startsAt,
          ends: c.endsAt,
          progress: `${Math.round(c.progress * 100)}%`,
          ...(c.isActive && { current: true }),
        })),
    };
  }

  async create(
    userId: string,
    input: IssueChanges & { team: string; title: string },
    signal?: AbortSignal,
  ) {
    const team = await this.team(userId, input.team, signal);
    const fields = await this.fields(userId, team, input, signal);
    const { issueCreate } = await this.call<{
      issueCreate: { success: boolean; issue: IssueRow };
    }>(
      userId,
      `mutation($input: IssueCreateInput!) {
        issueCreate(input: $input) { success issue { ${ISSUE_FIELDS} } }
      }`,
      { input: { teamId: team.id, ...fields } },
      signal,
    );
    return { created: issueOf(issueCreate.issue) };
  }

  async update(
    userId: string,
    id: string,
    changes: IssueChanges,
    signal?: AbortSignal,
  ) {
    const { issue } = await this.call<{
      issue: { id: string; team: { id: string; key: string } } | null;
    }>(
      userId,
      `query($id: String!) { issue(id: $id) { id team { id key } } }`,
      { id: issueId(id) },
      signal,
    );
    if (!issue) throw new ToolInputError(`There's no issue ${id}.`);
    const fields = await this.fields(userId, issue.team, changes, signal);
    if (!Object.keys(fields).length)
      throw new ToolInputError('Say what to change.');
    const { issueUpdate } = await this.call<{
      issueUpdate: { success: boolean; issue: IssueRow };
    }>(
      userId,
      `mutation($id: String!, $input: IssueUpdateInput!) {
        issueUpdate(id: $id, input: $input) { success issue { ${ISSUE_FIELDS} } }
      }`,
      { id: issue.id, input: fields },
      signal,
    );
    return { updated: issueOf(issueUpdate.issue) };
  }

  async comment(
    userId: string,
    id: string,
    body: string,
    signal?: AbortSignal,
  ) {
    const { commentCreate } = await this.call<{
      commentCreate: {
        success: boolean;
        comment: { url: string; issue: { identifier: string } };
      };
    }>(
      userId,
      `mutation($input: CommentCreateInput!) {
        commentCreate(input: $input) { success comment { url issue { identifier } } }
      }`,
      { input: { issueId: issueId(id), body } },
      signal,
    );
    return {
      commented: {
        issue: commentCreate.comment.issue.identifier,
        url: commentCreate.comment.url,
      },
    };
  }

  // ---------- Names to Linear's ids ----------

  private async team(userId: string, key: string, signal?: AbortSignal) {
    const { teams } = await this.call<{
      teams: { nodes: { id: string; key: string; name: string }[] };
    }>(userId, `{ teams(first: 100) { nodes { id key name } } }`, {}, signal);
    const want = key.trim().toLowerCase();
    const team = teams.nodes.find(
      (t) => t.key.toLowerCase() === want || t.name.toLowerCase() === want,
    );
    if (!team)
      throw new ToolInputError(
        `There's no team "${key}". Teams: ${teams.nodes.map((t) => `${t.key} (${t.name})`).join(', ') || 'none'}.`,
      );
    return team;
  }

  /** An issue's fields for Linear, from the words given. */
  private async fields(
    userId: string,
    team: { id: string; key: string },
    changes: IssueChanges,
    signal?: AbortSignal,
  ) {
    const fields: Record<string, unknown> = {};
    if (changes.title !== undefined) fields.title = changes.title;
    if (changes.description !== undefined)
      fields.description = changes.description;
    if (changes.priority !== undefined)
      fields.priority = PRIORITIES.indexOf(changes.priority);
    if (changes.status) {
      const { team: found } = await this.call<{
        team: { states: { nodes: { id: string; name: string }[] } };
      }>(
        userId,
        `query($id: String!) { team(id: $id) { states { nodes { id name } } } }`,
        { id: team.id },
        signal,
      );
      const state = found.states.nodes.find(
        (s) => s.name.toLowerCase() === changes.status!.trim().toLowerCase(),
      );
      if (!state)
        throw new ToolInputError(
          `${team.key} has no status "${changes.status}". Its statuses: ${found.states.nodes.map((s) => s.name).join(', ')}.`,
        );
      fields.stateId = state.id;
    }
    if (changes.assignee) {
      const who = changes.assignee.trim().toLowerCase();
      if (who === 'none') fields.assigneeId = null;
      else if (who === 'me') {
        const { viewer } = await this.call<{ viewer: { id: string } }>(
          userId,
          `{ viewer { id } }`,
          {},
          signal,
        );
        fields.assigneeId = viewer.id;
      } else {
        const { users } = await this.call<{
          users: {
            nodes: {
              id: string;
              name: string;
              displayName: string;
              email: string;
            }[];
          };
        }>(
          userId,
          `{ users(first: 250) { nodes { id name displayName email } } }`,
          {},
          signal,
        );
        const matches = users.nodes.filter((u) =>
          [u.name, u.displayName, u.email].some(
            (n) => n?.toLowerCase() === who,
          ),
        );
        const loose = matches.length
          ? matches
          : users.nodes.filter((u) => u.name.toLowerCase().includes(who));
        if (loose.length !== 1)
          throw new ToolInputError(
            loose.length
              ? `"${changes.assignee}" could be ${loose.map((u) => `${u.name} (${u.email})`).join(' or ')}: give their email.`
              : `No one in Linear is called "${changes.assignee}".`,
          );
        fields.assigneeId = loose[0].id;
      }
    }
    if (changes.project) {
      const { projects } = await this.call<{
        projects: { nodes: { id: string; name: string }[] };
      }>(userId, `{ projects(first: 250) { nodes { id name } } }`, {}, signal);
      const project = projects.nodes.find(
        (p) => p.name.toLowerCase() === changes.project!.trim().toLowerCase(),
      );
      if (!project)
        throw new ToolInputError(`There's no project "${changes.project}".`);
      fields.projectId = project.id;
    }
    return fields;
  }

  private async call<T>(
    userId: string,
    query: string,
    variables: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = await this.connections.accessToken(userId, 'linear');
    const res = await fetch(LINEAR_API, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      data?: T;
      errors?: { message?: string; extensions?: { code?: string } }[];
    };
    const error = body.errors?.[0];
    const code = error?.extensions?.code;
    if (res.status === 401 || code === 'AUTHENTICATION_ERROR')
      throw new NotConnectedError('linear');
    if (res.status === 429 || code === 'RATELIMITED')
      throw new IntegrationApiError(
        429,
        'Linear is limiting requests right now: try again in a minute.',
      );
    if (error) {
      if (/not found|entity not found/i.test(error.message ?? ''))
        throw new ToolInputError(`Not found in Linear: ${error.message}`);
      throw new IntegrationApiError(
        res.status,
        `Linear answered: ${error.message ?? 'an error'}`,
      );
    }
    if (!res.ok || !body.data)
      throw new IntegrationApiError(
        res.status,
        `Linear answered ${res.status}`,
      );
    return body.data;
  }
}

/** An issue as Linear's API takes it ("eng-12" → "ENG-12"; ids pass through). */
function issueId(id: string): string {
  const trimmed = id.trim().replace(/^.*linear\.app\/[^/]+\/issue\//, '');
  const key = trimmed.split('/')[0];
  if (IDENTIFIER.test(key)) return key.toUpperCase();
  if (/^[0-9a-f-]{36}$/i.test(key)) return key;
  throw new ToolInputError(`"${id}" isn't an issue: use its id, e.g. ENG-123.`);
}
