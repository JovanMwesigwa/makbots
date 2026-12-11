import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { Linear, PRIORITIES, type IssueChanges } from './linear.client.js';

const ISSUE_PROP = {
  type: 'string',
  description: 'The issue\'s id, e.g. "ENG-123" (or its Linear link)',
  maxLength: 200,
} satisfies ToolProp;

const TEAM_PROP = {
  type: 'string',
  description:
    'The team\'s key or name, e.g. "ENG" (linear_list_teams lists them)',
  maxLength: 80,
} satisfies ToolProp;

const CHANGE_PROPS = {
  description: {
    type: 'string',
    description: 'The description, in Markdown',
    maxLength: 20_000,
  },
  status: {
    type: 'string',
    description:
      'The workflow status by name, e.g. "Todo", "In Progress", "Done" (as the team names them)',
    maxLength: 80,
  },
  assignee: {
    type: 'string',
    description:
      'Who it\'s assigned to: their name or email, "me" (the user), or "none"',
    maxLength: 120,
  },
  priority: {
    type: 'string',
    description: 'Its priority',
    enum: PRIORITIES,
  },
  project: {
    type: 'string',
    description: 'The project it belongs to, by name',
    maxLength: 120,
  },
} satisfies Record<string, ToolProp>;

const text = (value: string | undefined, what: string, max: number) => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) throw new ToolInputError(`The ${what} is empty.`);
  if (trimmed.length > max)
    throw new ToolInputError(`The ${what} is too long (${max} at most).`);
  return trimmed;
};

const changesOf = (input: IssueChanges): IssueChanges => ({
  ...(input.title !== undefined && {
    title: text(input.title, 'title', 300),
  }),
  ...(input.description !== undefined && {
    description: text(input.description, 'description', 20_000),
  }),
  ...(input.status && { status: input.status }),
  ...(input.assignee && { assignee: input.assignee }),
  ...(input.priority && {
    priority: PRIORITIES.includes(input.priority) ? input.priority : undefined,
  }),
  ...(input.project && { project: input.project }),
});

/**
 * The agent functions for the user's Linear: seeing issues, projects and
 * cycles, and (granted separately) creating and updating issues and
 * commenting, as the user. Changes are made straight away: they're in
 * Linear's history and can be undone there.
 */
@Injectable()
@Can.Anyone()
export class LinearTools {
  constructor(
    private readonly linear: Linear,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'linear_list_teams',
    description:
      "Lists the teams in the user's Linear workspace, with their keys (the ENG in ENG-123).",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  listTeams(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('linear_list_teams', ctx, () =>
      this.linear.teams(currentReply().userId, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'linear_search_issues',
    description:
      'Finds Linear issues: by words (in titles and descriptions), or the most recently updated ones. Narrow by team, by open or done, or to the user\'s own. Open issues only unless you say "done" or "any".',
    inputSchema: objectSchema<{
      query?: string;
      team?: string;
      status?: 'open' | 'done' | 'any';
      mine?: boolean;
      limit?: number;
    }>(
      {
        query: {
          type: 'string',
          description: 'Words to search for, e.g. "bridge timeout"',
          maxLength: 200,
        },
        team: TEAM_PROP,
        status: {
          type: 'string',
          description: 'Open issues (the default), done ones, or any',
          enum: ['open', 'done', 'any'],
        },
        mine: {
          type: 'boolean',
          description: 'Only issues assigned to the user',
        },
        limit: { type: 'integer', description: 'How many, at most 50' },
      },
      [],
    ),
  })
  searchIssues(
    input: {
      query?: string;
      team?: string;
      status?: 'open' | 'done' | 'any';
      mine?: boolean;
      limit?: number;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('linear_search_issues', ctx, () =>
      this.linear.search(currentReply().userId, input, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'linear_read_issue',
    description:
      'Reads a Linear issue: its description, status, assignee, priority, labels, cycle and comments.',
    inputSchema: objectSchema<{ issue: string }>({ issue: ISSUE_PROP }, [
      'issue',
    ]),
  })
  readIssue(input: { issue: string }, ctx: AgentFunctionContext) {
    return this.runner.run('linear_read_issue', ctx, () =>
      this.linear.issue(currentReply().userId, input.issue, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'linear_list_projects',
    description:
      "Lists the projects in the user's Linear workspace, most recently updated first, with their state, progress, lead and target date.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  listProjects(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('linear_list_projects', ctx, () =>
      this.linear.projects(currentReply().userId, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'linear_list_cycles',
    description:
      "Lists Linear's current and upcoming cycles (sprints), with their dates and progress, for one team or all.",
    inputSchema: objectSchema<{ team?: string }>({ team: TEAM_PROP }, []),
  })
  listCycles(input: { team?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('linear_list_cycles', ctx, () =>
      this.linear.cycles(currentReply().userId, input.team, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'linear_create_issue',
    description:
      "Creates an issue in the user's Linear, as them, straight away. Give it a clear title and a description with what's needed (steps to reproduce for a bug). Answers with its id and link: share the link.",
    inputSchema: objectSchema<IssueChanges & { team: string; title: string }>(
      {
        team: TEAM_PROP,
        title: {
          type: 'string',
          description: 'A short title',
          maxLength: 300,
        },
        ...CHANGE_PROPS,
      },
      ['team', 'title'],
    ),
  })
  createIssue(
    input: IssueChanges & { team: string; title: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('linear_create_issue', ctx, () =>
      this.linear.create(
        currentReply().userId,
        { ...changesOf(input), team: input.team, title: input.title.trim() },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'linear_update_issue',
    description:
      'Changes a Linear issue, as the user, straight away: its status, assignee, priority, project, title or description. Give only what changes.',
    inputSchema: objectSchema<IssueChanges & { issue: string }>(
      {
        issue: ISSUE_PROP,
        title: {
          type: 'string',
          description: 'A new title',
          maxLength: 300,
        },
        ...CHANGE_PROPS,
      },
      ['issue'],
    ),
  })
  updateIssue(
    input: IssueChanges & { issue: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('linear_update_issue', ctx, () =>
      this.linear.update(
        currentReply().userId,
        input.issue,
        changesOf(input),
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'linear_comment',
    description:
      'Comments on a Linear issue, as the user, straight away. Markdown works.',
    inputSchema: objectSchema<{ issue: string; body: string }>(
      {
        issue: ISSUE_PROP,
        body: {
          type: 'string',
          description: 'The comment, in Markdown',
          maxLength: 10_000,
        },
      },
      ['issue', 'body'],
    ),
  })
  comment(input: { issue: string; body: string }, ctx: AgentFunctionContext) {
    return this.runner.run('linear_comment', ctx, async () =>
      this.linear.comment(
        currentReply().userId,
        input.issue,
        text(input.body, 'comment', 10_000)!,
        ctx.signal,
      ),
    );
  }
}
