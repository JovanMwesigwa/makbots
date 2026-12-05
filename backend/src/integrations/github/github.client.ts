import { Injectable } from '@nestjs/common';
import {
  ConnectionsService,
  NotConnectedError,
} from '../connections/connections.service.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { GITHUB_API, GITHUB_HEADERS } from './github-oauth.js';

const TIMEOUT_MS = 15_000;
/** A file's text, at most (the rest is cut, and says so). */
const FILE_CHARS = 40_000;
/** Each changed file's diff in a pull request, at most, and all of them together. */
const PATCH_CHARS = 3_000;
const PATCHES_CHARS = 40_000;
/** Issue and PR bodies and comments, at most. */
const BODY_CHARS = 4_000;

/** "owner/name". */
export const REPO =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

const clip = (text: string | null | undefined, max: number) => {
  if (!text) return '';
  return text.length > max
    ? `${text.slice(0, max)}\n… (cut: ${text.length - max} more characters)`
    : text;
};

/** The first line of a commit message. */
const headline = (message: string) => message.split('\n')[0].slice(0, 200);

type User = { login?: string } | null;
type Label = { name?: string } | string;
const labels = (list?: Label[]) =>
  (list ?? []).map((l) => (typeof l === 'string' ? l : (l.name ?? '')));

/**
 * GitHub's REST API with the user's token (ConnectionsService), read-only.
 * The token is the makbots GitHub App's user token: it sees what the user
 * can see, but only on the repositories the app is installed on. Answers
 * are trimmed to what an agent needs.
 */
@Injectable()
export class GitHub {
  constructor(private readonly connections: ConnectionsService) {}

  /** The repositories the app may see for the user, most recently pushed first. */
  async listRepos(userId: string, signal?: AbortSignal) {
    const { installations } = await this.call<{
      installations: { id: number; account?: User }[];
    }>(userId, '/user/installations?per_page=100', signal);
    const repos = (
      await Promise.all(
        installations.map((i) =>
          this.call<{
            repositories: {
              full_name: string;
              private: boolean;
              description: string | null;
              default_branch: string;
              language: string | null;
              pushed_at: string | null;
              archived: boolean;
            }[];
          }>(
            userId,
            `/user/installations/${i.id}/repositories?per_page=100`,
            signal,
          ),
        ),
      )
    ).flatMap((r) => r.repositories);
    return {
      repositories: repos
        .sort((a, b) => (b.pushed_at ?? '').localeCompare(a.pushed_at ?? ''))
        .map((r) => ({
          repo: r.full_name,
          private: r.private,
          description: r.description ?? undefined,
          defaultBranch: r.default_branch,
          language: r.language ?? undefined,
          lastPush: r.pushed_at ?? undefined,
          ...(r.archived && { archived: true }),
        })),
      ...(installations.length === 0 && {
        note: "The user hasn't chosen any repositories for makbots yet: they can on the Apps page (GitHub → Choose repositories).",
      }),
      // Installed, but nothing visible: no repository chosen, or the
      // makbots GitHub App has no repository permissions.
      ...(installations.length > 0 &&
        repos.length === 0 && {
          note: "makbots can't see any of the user's repositories yet: they can choose repositories on the Apps page (GitHub → Choose repositories). If they already have, makbots' GitHub App needs its repository permissions (Contents, Issues, Pull requests, Actions: read-only) set up and accepted on GitHub.",
        }),
    };
  }

  /** A file's text, or a folder's entries. */
  async read(
    userId: string,
    q: { repo: string; path?: string; ref?: string },
    signal?: AbortSignal,
  ) {
    const path = (q.path ?? '').replace(/^\/+|\/+$/g, '');
    const query = q.ref ? `?ref=${encodeURIComponent(q.ref)}` : '';
    const body = await this.call<
      | {
          type: string;
          path: string;
          size: number;
          encoding?: string;
          content?: string;
        }
      | { type: string; name: string; path: string; size: number }[]
    >(
      userId,
      `/repos/${q.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}${query}`,
      signal,
    );
    if (Array.isArray(body))
      return {
        folder: path || '/',
        entries: body.map((e) => ({
          name: e.name,
          type: e.type === 'dir' ? 'folder' : e.type,
          ...(e.type === 'file' && { size: e.size }),
        })),
      };
    if (body.type !== 'file' || body.encoding !== 'base64' || !body.content)
      return {
        path: body.path,
        note:
          body.type === 'file'
            ? 'Too big to read through the API (over 1 MB).'
            : `It's a ${body.type}, not a file.`,
      };
    const bytes = Buffer.from(body.content, 'base64');
    if (bytes.includes(0))
      return { path: body.path, size: body.size, note: 'A binary file.' };
    return {
      path: body.path,
      size: body.size,
      text: clip(bytes.toString('utf8'), FILE_CHARS),
    };
  }

  /** Code matching words, in one repository or every one the app may see. */
  async searchCode(
    userId: string,
    q: { query: string; repo?: string },
    signal?: AbortSignal,
  ) {
    const scope = q.repo
      ? ` repo:${q.repo}`
      : (await this.listRepos(userId, signal)).repositories
          .slice(0, 20)
          .map((r) => ` repo:${r.repo}`)
          .join('');
    const body = await this.call<{
      total_count: number;
      items: { path: string; repository: { full_name: string } }[];
    }>(
      userId,
      `/search/code?per_page=20&q=${encodeURIComponent(`${q.query}${scope}`)}`,
      signal,
    );
    return {
      total: body.total_count,
      matches: body.items.map((i) => ({
        repo: i.repository.full_name,
        path: i.path,
      })),
    };
  }

  /** Recent commits, newest first: on a branch, touching a path, since a date. */
  async listCommits(
    userId: string,
    q: { repo: string; branch?: string; path?: string; since?: string },
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({ per_page: '20' });
    if (q.branch) params.set('sha', q.branch);
    if (q.path) params.set('path', q.path);
    if (q.since) params.set('since', new Date(q.since).toISOString());
    const commits = await this.call<
      {
        sha: string;
        commit: {
          message: string;
          author?: { name?: string; date?: string };
        };
        author: User;
      }[]
    >(userId, `/repos/${q.repo}/commits?${params}`, signal);
    return {
      commits: commits.map((c) => ({
        sha: c.sha.slice(0, 7),
        message: headline(c.commit.message),
        author: c.author?.login ?? c.commit.author?.name,
        date: c.commit.author?.date,
      })),
    };
  }

  /** Issues or pull requests, matching words or not, newest first (GitHub's issue search). */
  async listIssues(
    userId: string,
    q: {
      repo: string;
      kind: 'issue' | 'pr';
      state?: 'open' | 'closed' | 'all';
      query?: string;
    },
    signal?: AbortSignal,
  ) {
    const state = q.state ?? 'open';
    const search = [
      `repo:${q.repo}`,
      `is:${q.kind}`,
      ...(state === 'all' ? [] : [`is:${state}`]),
      q.query ?? '',
    ]
      .join(' ')
      .trim();
    const body = await this.call<{
      total_count: number;
      items: {
        number: number;
        title: string;
        state: string;
        user: User;
        labels?: Label[];
        comments: number;
        created_at: string;
        updated_at: string;
        pull_request?: { merged_at?: string | null };
        draft?: boolean;
      }[];
    }>(
      userId,
      `/search/issues?per_page=25&sort=updated&q=${encodeURIComponent(search)}`,
      signal,
    );
    return {
      total: body.total_count,
      items: body.items.map((i) => ({
        number: i.number,
        title: i.title,
        state: i.pull_request?.merged_at ? 'merged' : i.state,
        ...(i.draft && { draft: true }),
        author: i.user?.login,
        labels: labels(i.labels),
        comments: i.comments,
        updated: i.updated_at,
      })),
    };
  }

  /** One issue with its comments. */
  async readIssue(
    userId: string,
    q: { repo: string; number: number },
    signal?: AbortSignal,
  ) {
    const [issue, comments] = await Promise.all([
      this.call<{
        number: number;
        title: string;
        state: string;
        body: string | null;
        user: User;
        labels?: Label[];
        assignees?: User[];
        created_at: string;
        closed_at: string | null;
        pull_request?: unknown;
      }>(userId, `/repos/${q.repo}/issues/${q.number}`, signal),
      this.call<{ user: User; body: string | null; created_at: string }[]>(
        userId,
        `/repos/${q.repo}/issues/${q.number}/comments?per_page=30`,
        signal,
      ),
    ]);
    return {
      number: issue.number,
      title: issue.title,
      ...(issue.pull_request !== undefined && {
        note: 'This is a pull request: github_read_pull_request shows its changes.',
      }),
      state: issue.state,
      author: issue.user?.login,
      labels: labels(issue.labels),
      assignees: (issue.assignees ?? []).map((a) => a?.login),
      opened: issue.created_at,
      ...(issue.closed_at && { closed: issue.closed_at }),
      body: clip(issue.body, BODY_CHARS),
      comments: comments.map((c) => ({
        author: c.user?.login,
        at: c.created_at,
        body: clip(c.body, BODY_CHARS),
      })),
    };
  }

  /** One pull request: what it is, its review state and its changed files (diffs trimmed). */
  async readPullRequest(
    userId: string,
    q: { repo: string; number: number },
    signal?: AbortSignal,
  ) {
    const [pr, files, reviews] = await Promise.all([
      this.call<{
        number: number;
        title: string;
        state: string;
        draft: boolean;
        merged_at: string | null;
        body: string | null;
        user: User;
        head: { ref: string };
        base: { ref: string };
        additions: number;
        deletions: number;
        changed_files: number;
        mergeable_state?: string;
        created_at: string;
      }>(userId, `/repos/${q.repo}/pulls/${q.number}`, signal),
      this.call<
        {
          filename: string;
          status: string;
          additions: number;
          deletions: number;
          patch?: string;
        }[]
      >(
        userId,
        `/repos/${q.repo}/pulls/${q.number}/files?per_page=100`,
        signal,
      ),
      this.call<{ user: User; state: string; submitted_at?: string }[]>(
        userId,
        `/repos/${q.repo}/pulls/${q.number}/reviews?per_page=50`,
        signal,
      ),
    ]);
    let budget = PATCHES_CHARS;
    return {
      number: pr.number,
      title: pr.title,
      state: pr.merged_at ? 'merged' : pr.state,
      ...(pr.draft && { draft: true }),
      author: pr.user?.login,
      branch: `${pr.head.ref} → ${pr.base.ref}`,
      opened: pr.created_at,
      body: clip(pr.body, BODY_CHARS),
      size: `+${pr.additions} −${pr.deletions} in ${pr.changed_files} files`,
      reviews: reviews
        .filter((r) => r.state !== 'COMMENTED' && r.state !== 'PENDING')
        .map((r) => ({ by: r.user?.login, state: r.state.toLowerCase() })),
      files: files.map((f) => {
        const patch = f.patch
          ? clip(f.patch, Math.min(PATCH_CHARS, Math.max(budget, 0)))
          : '';
        budget -= patch.length;
        return {
          file: f.filename,
          status: f.status,
          changes: `+${f.additions} −${f.deletions}`,
          ...(patch && { diff: patch }),
        };
      }),
    };
  }

  /** Recent GitHub Actions runs, newest first. */
  async listRuns(
    userId: string,
    q: { repo: string; branch?: string; status?: string },
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({ per_page: '15' });
    if (q.branch) params.set('branch', q.branch);
    if (q.status) params.set('status', q.status);
    const body = await this.call<{
      workflow_runs: {
        id: number;
        name: string | null;
        display_title?: string;
        status: string | null;
        conclusion: string | null;
        head_branch: string | null;
        event: string;
        created_at: string;
        html_url: string;
      }[];
    }>(userId, `/repos/${q.repo}/actions/runs?${params}`, signal);
    return {
      runs: body.workflow_runs.map((r) => ({
        workflow: r.name,
        title: r.display_title,
        status: r.conclusion ?? r.status,
        branch: r.head_branch,
        trigger: r.event,
        started: r.created_at,
        link: r.html_url,
      })),
    };
  }

  private async call<T>(
    userId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = await this.connections.accessToken(userId, 'github');
    const res = await fetch(`${GITHUB_API}${path}`, {
      headers: { ...GITHUB_HEADERS, authorization: `Bearer ${token}` },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as T & {
      message?: string;
    };
    if (res.ok) return body;
    // The token stopped working (revoked, app uninstalled).
    if (res.status === 401) throw new NotConnectedError('github');
    if (res.status === 404)
      throw new ToolInputError(
        "Not found: it doesn't exist, or makbots hasn't been given that repository (the user chooses repositories on the Apps page).",
      );
    if (res.status === 422)
      throw new ToolInputError(
        `GitHub couldn't do that search${body.message ? `: ${body.message}` : ''}.`,
      );
    throw new IntegrationApiError(
      res.status,
      res.status === 429 || /rate limit/i.test(body.message ?? '')
        ? 'GitHub is limiting requests right now: try again in a minute.'
        : `GitHub answered ${res.status}${body.message ? `: ${body.message}` : ''}`,
    );
  }
}
