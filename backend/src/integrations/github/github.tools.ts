import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { GitHub, REPO } from './github.client.js';

const REPO_PROP = {
  type: 'string',
  description:
    'The repository as "owner/name", e.g. "acme/api" (github_list_repos lists them)',
  maxLength: 140,
} satisfies ToolProp;

const NUMBER_PROP = (what: string) =>
  ({
    type: 'integer',
    description: `The ${what}'s number, e.g. 42`,
  }) satisfies ToolProp;

/** The chat's request to choose repositories on GitHub (approved once they have). */
const CHOOSE_REPOS = 'github_choose_repos';

const repoOf = (repo: string) => {
  const r = repo
    .trim()
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '');
  if (!REPO.test(r))
    throw new ToolInputError(`"${repo}" isn't a repository: use "owner/name".`);
  return r;
};

const numberOf = (n: number) => {
  if (!Number.isInteger(n) || n < 1)
    throw new ToolInputError('Give the number, e.g. 42.');
  return n;
};

/**
 * The agent functions for the user's GitHub: reading repositories, code,
 * issues, pull requests and Actions runs, on the repositories they gave the
 * makbots GitHub App. Read-only, so nothing asks for approval. An agent
 * gets them when the person it's working for has granted it
 * (GrantsService), run through IntegrationTools (no access: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class GitHubTools implements OnModuleInit {
  constructor(
    private readonly github: GitHub,
    private readonly runner: IntegrationTools,
    private readonly approvals: ApprovalsService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    // Approved by the chat once the user is back from choosing repositories
    // on GitHub: the agent gets the list it asked for.
    this.approvals.registerExternal(CHOOSE_REPOS, (row) =>
      this.github.listRepos(row.requestedForId),
    );
  }

  @AgentFunction({
    name: 'github_list_repos',
    description:
      "Lists the user's GitHub repositories you can see (the ones they chose for makbots), most recently pushed first, with their default branch. Start here when you don't know the repository's full name, or when a repository isn't found. If you can see none, it asks the user to choose some right here in the chat and answers \"pending\": the card speaks for itself, so write nothing after the call. Once you're told it was approved you get the list; carry on with the request.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  listRepos(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('github_list_repos', ctx, async () => {
      const found = await this.github.listRepos(
        currentReply().userId,
        ctx.signal,
      );
      return found.repositories.length
        ? found
        : this.askToChooseRepos(ctx.toolCallId);
    });
  }

  /**
   * makbots sees none of the user's repositories: the chat shows a card to
   * choose some on GitHub and come back. Back, it's approved and the agent
   * gets the list; "Not now" turns it down. Asked once at a time.
   */
  private async askToChooseRepos(toolCallId: string) {
    const reply = currentReply();
    const waiting = await this.prisma.toolApproval.count({
      where: {
        conversationId: reply.conversationId,
        status: ApprovalStatus.PENDING,
        toolName: CHOOSE_REPOS,
      },
    });
    if (waiting)
      return {
        alreadyAsked: true,
        approvalId: null,
        note: "You've already asked the user to choose repositories and they haven't yet. Don't ask again: say in a sentence that it's waiting for them above, and stop. You'll be told when they have.",
      };
    return this.approvals.request(reply, {
      toolCallId,
      toolName: CHOOSE_REPOS,
      input: { integration: 'github' },
      title: 'Choose GitHub repositories',
      detail: 'See repositories and code',
    });
  }

  @AgentFunction({
    name: 'github_read_file',
    description:
      "Reads a file in a GitHub repository, or lists a folder's contents (leave the path out for the top folder). On the default branch unless you give a branch, tag or commit.",
    inputSchema: objectSchema<{ repo: string; path?: string; ref?: string }>(
      {
        repo: REPO_PROP,
        path: {
          type: 'string',
          description:
            'The file or folder, e.g. "src/app.ts"; none for the top',
          maxLength: 500,
        },
        ref: {
          type: 'string',
          description:
            'A branch, tag or commit; the default branch when left out',
          maxLength: 200,
        },
      },
      ['repo'],
    ),
  })
  readFile(
    input: { repo: string; path?: string; ref?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_read_file', ctx, () =>
      this.github.read(
        currentReply().userId,
        { ...input, repo: repoOf(input.repo) },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'github_search_code',
    description:
      'Searches code on GitHub for words (names, error messages, settings), in one repository or all the ones you can see. Answers the files that match; read them with github_read_file.',
    inputSchema: objectSchema<{ query: string; repo?: string }>(
      {
        query: {
          type: 'string',
          description:
            'What to look for, in GitHub code search syntax, e.g. "createUser" or "TODO language:ts"',
          maxLength: 200,
        },
        repo: {
          ...REPO_PROP,
          description: `${REPO_PROP.description}; all of them when left out`,
        },
      },
      ['query'],
    ),
  })
  searchCode(
    input: { query: string; repo?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_search_code', ctx, () =>
      this.github.searchCode(
        currentReply().userId,
        { query: input.query, ...(input.repo && { repo: repoOf(input.repo) }) },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'github_list_commits',
    description:
      'Lists recent commits in a GitHub repository, newest first: on a branch, touching a file or folder, or since a date.',
    inputSchema: objectSchema<{
      repo: string;
      branch?: string;
      path?: string;
      since?: string;
    }>(
      {
        repo: REPO_PROP,
        branch: {
          type: 'string',
          description: 'The branch; the default when left out',
          maxLength: 200,
        },
        path: {
          type: 'string',
          description: 'Only commits touching this file or folder',
          maxLength: 500,
        },
        since: {
          type: 'string',
          description:
            'Only commits after this, as ISO 8601, e.g. "2026-12-01T00:00:00Z"',
          maxLength: 40,
        },
      },
      ['repo'],
    ),
  })
  listCommits(
    input: { repo: string; branch?: string; path?: string; since?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_list_commits', ctx, () => {
      if (input.since && Number.isNaN(new Date(input.since).getTime()))
        throw new ToolInputError(
          'since must be a date, e.g. 2026-12-01T00:00:00Z.',
        );
      return this.github.listCommits(
        currentReply().userId,
        { ...input, repo: repoOf(input.repo) },
        ctx.signal,
      );
    });
  }

  @AgentFunction({
    name: 'github_list_issues',
    description:
      'Lists issues or pull requests in a GitHub repository, most recently updated first, optionally matching words (GitHub search syntax: "label:bug", "author:ana", "review-requested:@me").',
    inputSchema: objectSchema<{
      repo: string;
      kind: 'issue' | 'pr';
      state?: 'open' | 'closed' | 'all';
      query?: string;
    }>(
      {
        repo: REPO_PROP,
        kind: {
          type: 'string',
          description: 'Issues or pull requests',
          enum: ['issue', 'pr'],
        },
        state: {
          type: 'string',
          description: 'Open (the default), closed, or all',
          enum: ['open', 'closed', 'all'],
        },
        query: {
          type: 'string',
          description: 'Words or filters to match',
          maxLength: 200,
        },
      },
      ['repo', 'kind'],
    ),
  })
  listIssues(
    input: {
      repo: string;
      kind: 'issue' | 'pr';
      state?: 'open' | 'closed' | 'all';
      query?: string;
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_list_issues', ctx, () =>
      this.github.listIssues(
        currentReply().userId,
        { ...input, repo: repoOf(input.repo) },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'github_read_issue',
    description: 'Reads one GitHub issue, with its comments.',
    inputSchema: objectSchema<{ repo: string; number: number }>(
      { repo: REPO_PROP, number: NUMBER_PROP('issue') },
      ['repo', 'number'],
    ),
  })
  readIssue(
    input: { repo: string; number: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_read_issue', ctx, () =>
      this.github.readIssue(
        currentReply().userId,
        { repo: repoOf(input.repo), number: numberOf(input.number) },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'github_read_pull_request',
    description:
      'Reads one GitHub pull request: what it does, its branches, reviews, and the files it changes with their diffs (long diffs are cut).',
    inputSchema: objectSchema<{ repo: string; number: number }>(
      { repo: REPO_PROP, number: NUMBER_PROP('pull request') },
      ['repo', 'number'],
    ),
  })
  readPullRequest(
    input: { repo: string; number: number },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_read_pull_request', ctx, () =>
      this.github.readPullRequest(
        currentReply().userId,
        { repo: repoOf(input.repo), number: numberOf(input.number) },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'github_list_runs',
    description:
      'Lists recent GitHub Actions runs in a repository (builds, tests, deploys), newest first, with how each went: use it for "is the build green?" or "why did the deploy fail?".',
    inputSchema: objectSchema<{
      repo: string;
      branch?: string;
      status?: string;
    }>(
      {
        repo: REPO_PROP,
        branch: {
          type: 'string',
          description: 'Only runs on this branch',
          maxLength: 200,
        },
        status: {
          type: 'string',
          description: 'Only runs that ended like this',
          enum: ['success', 'failure', 'in_progress', 'queued', 'cancelled'],
        },
      },
      ['repo'],
    ),
  })
  listRuns(
    input: { repo: string; branch?: string; status?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('github_list_runs', ctx, () =>
      this.github.listRuns(
        currentReply().userId,
        { ...input, repo: repoOf(input.repo) },
        ctx.signal,
      ),
    );
  }
}
