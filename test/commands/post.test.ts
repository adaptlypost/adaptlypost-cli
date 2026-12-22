import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PostValidationReport, SocialAccount, SocialPostPlatform } from '../../src/api/types.js';

vi.mock('../../src/api/client.js', () => ({
  listPosts: vi.fn(),
  getPost: vi.fn(),
  createPost: vi.fn(),
  updatePost: vi.fn(),
  deletePost: vi.fn(),
  publishDraft: vi.fn(),
  unschedulePost: vi.fn(),
  setPostLabels: vi.fn(),
  listPostResults: vi.fn(),
  markPostPosted: vi.fn(),
  editPublishedPost: vi.fn(),
  retryFailedPlatforms: vi.fn(),
  bulkSchedulePosts: vi.fn(),
  listSocialAccounts: vi.fn(),
  listPinterestBoards: vi.fn(),
  createUploadUrls: vi.fn(),
  validatePost: vi.fn(),
  validateBulkPosts: vi.fn(),
}));

const client = await import('../../src/api/client.js');

const PLATFORM_ROW_DEFAULTS = {
  mediaOverrideUrls: [],
  mediaOverrideAltTexts: [],
  threadReplies: [],
  threadReplyMediaUrls: [],
  threadReplyIds: [],
  firstCommentMediaUrls: [],
  twitterKeepLinks: false,
  tumblrTags: [],
  wordpressCategoryIds: [],
  wordpressTags: [],
  wordpressStatus: 'PUBLISH',
  redditTarget: 'SUBREDDIT',
  editableFields: [],
} satisfies Partial<SocialPostPlatform>;
const { registerPostCommands } = await import('../../src/commands/post.js');
const { initOutput, setOutputMode } = await import('../../src/core/output.js');
const { ApiError } = await import('../../src/core/errors.js');

const workspace = mkdtempSync(join(tmpdir(), 'adaptlypost-cli-post-'));

const accounts: SocialAccount[] = [
  {
    id: 'tw_4d1b',
    platform: 'TWITTER',
    displayName: 'Acme',
    username: 'acme',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'li_22aa',
    platform: 'LINKEDIN',
    displayName: 'Acme Inc',
    username: 'acme-inc',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'ig_7c3e',
    platform: 'INSTAGRAM',
    displayName: 'Acme',
    username: 'acme.ig',
    avatarUrl: '',
    status: 'active',
  },
];

let written: string[] = [];

const build = (): Command => {
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  program.option('-p, --profile <name>').option('--json').option('-q, --quiet').option('-y, --yes').option('--no-input').option('--full-ids');
  registerPostCommands(program);
  return program;
};

const run = (argv: string[]): Promise<unknown> => build().parseAsync(argv, { from: 'user' });

const stdoutJson = (): Record<string, unknown> => JSON.parse(written.join('')) as Record<string, unknown>;

beforeEach(() => {
  vi.stubEnv('XDG_CONFIG_HOME', workspace);
  vi.stubEnv('CI', '');
  written = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    written.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  initOutput({ json: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the post command tree', () => {
  it('registers every verb with its aliases', () => {
    const post = build().commands.find((command) => command.name() === 'post');
    const names = post?.commands.map((command) => command.name()) ?? [];

    expect(names).toEqual([
      'list',
      'view',
      'create',
      'update',
      'delete',
      'publish',
      'unschedule',
      'labels',
      'mark-posted',
      'edit-live',
      'results',
      'retry',
      'bulk',
      'watch',
    ]);

    const aliasOf = (name: string): string[] => post?.commands.find((command) => command.name() === name)?.aliases() ?? [];

    expect(aliasOf('list')).toContain('ls');
    expect(aliasOf('delete')).toContain('rm');
    expect(aliasOf('view')).toContain('get');
  });
});

describe('post list', () => {
  it('passes the filters through and prints the machine document', async () => {
    vi.mocked(client.listPosts).mockResolvedValue({
      posts: [
        {
          id: 'post_1',
          status: 'SCHEDULED',
          contentType: 'TEXT',
          timezone: 'UTC',
          mediaUrls: [],
          platforms: [],
          createdAt: '',
          updatedAt: '',
          userId: 'u',
          mediaRetained: true,
          labels: [],
        },
      ],
      total: 47,
      hasMore: true,
    });

    await run(['post', 'list', '--limit', '5', '--status', 'SCHEDULED', '--platform', 'TWITTER']);

    expect(client.listPosts).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 5,
        offset: 0,
        statuses: ['SCHEDULED'],
        platforms: ['TWITTER'],
        sortOrder: 'NEWEST',
      })
    );

    const document = stdoutJson();
    expect(document.ok).toBe(true);
    expect(document.command).toBe('post.list');
    expect(document.meta).toMatchObject({ total: 47, hasMore: true });
  });

  it('refuses a status that is not in the enum', async () => {
    await expect(run(['post', 'list', '--status', 'NOPE'])).rejects.toMatchObject({ exitCode: 2 });
  });

  it("refuses a limit outside the endpoint's bounds", async () => {
    await expect(run(['post', 'list', '--limit', '500'])).rejects.toMatchObject({ exitCode: 2 });
  });
});

describe('post create', () => {
  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });
  });

  it('routes accounts into their platform arrays and sends the post', async () => {
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_9c3e1f',
      queuedPlatforms: ['TWITTER', 'LINKEDIN'],
      skippedPlatforms: [],
      isScheduled: false,
    });

    await run(['post', 'create', '-t', 'Shipping the CLI today.', '-P', 'TWITTER', '-P', 'LINKEDIN', '-a', 'tw_4d1b', '-a', 'li_22aa']);

    expect(client.createPost).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Shipping the CLI today.',
        platforms: ['TWITTER', 'LINKEDIN'],
        contentType: 'TEXT',
        timezone: 'UTC',
        twitterConnectionIds: ['tw_4d1b'],
        linkedinConnectionIds: ['li_22aa'],
      })
    );
  });

  it('reads the post from a markdown file and lets flags win', async () => {
    const file = join(workspace, 'launch.md');
    writeFileSync(
      file,
      ['---', 'platforms: [TWITTER]', 'accounts: [tw_4d1b]', 'at: 2026-09-20T09:00:00Z', 'timezone: Europe/Berlin', '---', 'From the file.', ''].join(
        '\n'
      )
    );

    await run(['post', 'create', '--file', file, '--timezone', 'UTC', '--print-body']);

    const body = stdoutJson().data as Record<string, unknown>;
    expect(body).toMatchObject({
      text: 'From the file.',
      platforms: ['TWITTER'],
      timezone: 'UTC',
      scheduledAt: '2026-09-20T09:00:00.000Z',
      twitterConnectionIds: ['tw_4d1b'],
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('builds a LinkedIn document post from --type DOCUMENT and --document-title', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Our Q3 report',
      '-a',
      'li_22aa',
      '--type',
      'document',
      '-m',
      'https://cdn.example.com/q3.pdf',
      '--document-title',
      'Q3 report',
      '--print-body',
    ]);

    const body = stdoutJson().data as Record<string, unknown>;
    expect(body).toMatchObject({
      platforms: ['LINKEDIN'],
      contentType: 'DOCUMENT',
      mediaUrls: ['https://cdn.example.com/q3.pdf'],
      linkedinConnectionIds: ['li_22aa'],
      linkedinConfigs: [{ connectionId: 'li_22aa', documentTitle: 'Q3 report' }],
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('quotes an X post with --x-quote and reshares a LinkedIn post with --li-reshare', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Worth a read',
      '-a',
      'tw_4d1b',
      '-a',
      'li_22aa',
      '--x-quote',
      'https://x.com/acme/status/1850000000000000000',
      '--li-reshare',
      'urn:li:share:7200000000000000000',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      twitterConfigs: [
        {
          connectionId: 'tw_4d1b',
          quoteOf: 'https://x.com/acme/status/1850000000000000000',
        },
      ],
      linkedinConfigs: [
        {
          connectionId: 'li_22aa',
          reshareOf: 'urn:li:share:7200000000000000000',
        },
      ],
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('publishes an Instagram reel as a trial reel from --ig-type and --ig-trial', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Behind the scenes',
      '-a',
      'ig_7c3e',
      '-m',
      'https://cdn.example.com/clip.mp4',
      '--ig-type',
      'reel',
      '--ig-trial',
      'ss_performance',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      instagramConnectionIds: ['ig_7c3e'],
      instagramConfigs: [
        {
          connectionId: 'ig_7c3e',
          postType: 'REEL',
          trialGraduation: 'SS_PERFORMANCE',
        },
      ],
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('refuses an unknown --ig-trial value before sending anything', async () => {
    await expect(run(['post', 'create', '-t', 'Clip', '-a', 'ig_7c3e', '-m', 'https://cdn/clip.mp4', '--ig-trial', 'later'])).rejects.toMatchObject({
      exitCode: 2,
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('infers DOCUMENT from a single document file', async () => {
    await run(['post', 'create', '-t', 'Deck', '-a', 'li_22aa', '-m', 'https://cdn/deck.pptx', '--print-body']);

    expect((stdoutJson().data as Record<string, unknown>).contentType).toBe('DOCUMENT');
  });

  it('refuses a DOCUMENT post aimed at another platform before sending it', async () => {
    await expect(run(['post', 'create', '-t', 'Deck', '-a', 'li_22aa', '-a', 'tw_4d1b', '-m', 'https://cdn/deck.pdf'])).rejects.toMatchObject({
      exitCode: 5,
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('sends a recurrence built from --repeat, --every, --on and --until', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Weekly tip',
      '-a',
      'tw_4d1b',
      '--at',
      '2027-01-04T09:00:00Z',
      '--repeat',
      'weekly',
      '--every',
      '2',
      '--on',
      'mon',
      '--on',
      'THURSDAY',
      '--until',
      '2027-06-30',
      '--print-body',
    ]);

    expect((stdoutJson().data as Record<string, unknown>).recurrence).toEqual({
      frequency: 'WEEKLY',
      interval: 2,
      weekdays: ['MONDAY', 'THURSDAY'],
      endsOn: '2027-06-30',
    });
  });

  it('sends a yearly recurrence', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Happy birthday, Acme',
      '-a',
      'tw_4d1b',
      '--at',
      '2027-03-01T09:00:00Z',
      '--repeat',
      'yearly',
      '--count',
      '5',
      '--print-body',
    ]);

    expect((stdoutJson().data as Record<string, unknown>).recurrence).toEqual({
      frequency: 'YEARLY',
      maxOccurrences: 5,
    });
  });

  it('returns the recurringPostId the API sends back', async () => {
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: ['TWITTER'],
      skippedPlatforms: [],
      isScheduled: true,
      scheduledAt: '2027-01-04T09:00:00.000Z',
      recurringPostId: 'rp_1',
    });

    await run(['post', 'create', '-t', 'Daily', '-a', 'tw_4d1b', '--at', '2027-01-04T09:00:00Z', '--repeat', 'DAILY', '--count', '10']);

    expect(client.createPost).toHaveBeenCalledWith(
      expect.objectContaining({
        recurrence: { frequency: 'DAILY', maxOccurrences: 10 },
      })
    );
    expect(stdoutJson()).toMatchObject({
      command: 'post.create',
      data: { recurringPostId: 'rp_1' },
    });
  });

  it('reports a post sent for approval as a waiting draft and does not watch it', async () => {
    setOutputMode('human');
    const warnings: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      warnings.push(String(chunk));
      return true;
    });
    vi.mocked(client.getPost).mockClear();
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      skippedPlatforms: [],
      isScheduled: false,
      scheduledAt: '2027-01-04T09:00:00.000Z',
      awaitingApproval: true,
    } as never);

    await run(['post', 'create', '-t', 'Launch', '-a', 'tw_4d1b', '--at', '2027-01-04T09:00:00Z', '--watch']);

    expect(written.join('')).toMatch(/DRAFT, waiting for approval/);
    expect(written.join('')).not.toMatch(/scheduled|post watch/);
    expect(warnings.join('')).toContain('approve');
    expect(client.getPost).not.toHaveBeenCalled();
  });

  it('reads the repeat keys from the frontmatter and lets --count replace until', async () => {
    const file = join(workspace, 'weekly.md');
    writeFileSync(
      file,
      ['---', 'accounts: [tw_4d1b]', 'at: 2027-01-04T09:00:00Z', 'repeat: WEEKLY', 'until: 2027-06-30', '---', 'Tip', ''].join('\n')
    );

    await run(['post', 'create', '--file', file, '--count', '5', '--print-body']);

    expect((stdoutJson().data as Record<string, unknown>).recurrence).toEqual({
      frequency: 'WEEKLY',
      maxOccurrences: 5,
    });
  });

  it('refuses bad repeat flags before sending anything', async () => {
    const base = ['post', 'create', '-t', 'hi', '-a', 'tw_4d1b', '--at', '2027-01-04T09:00:00Z'];

    for (const flags of [
      ['--repeat', 'DAILY', '--until', '2027-02-01', '--count', '5'],
      ['--repeat', 'DAILY', '--every', '0'],
      ['--repeat', 'DAILY', '--count', '366'],
      ['--repeat', 'WEEKLY', '--on', 'mon,thu'],
      ['--repeat', 'WEEKLY', '--on', 'someday'],
      ['--repeat', 'HOURLY'],
      ['--repeat', 'DAILY', '--until', '31/12/2027'],
      ['--every', '2'],
    ]) {
      await expect(run([...base, ...flags])).rejects.toMatchObject({
        exitCode: 2,
      });
    }
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('refuses --repeat without --at', async () => {
    await expect(run(['post', 'create', '-t', 'hi', '-a', 'tw_4d1b', '--repeat', 'DAILY'])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('keeps the planned date of a draft created with --draft and --at', async () => {
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_9c3e1f',
      queuedPlatforms: [],
      skippedPlatforms: [],
      isScheduled: false,
      scheduledAt: '2027-01-04T09:00:00.000Z',
    });

    await run(['post', 'create', '-t', 'hi', '-a', 'tw_4d1b', '--at', '2027-01-04T09:00:00Z', '--draft']);

    expect(client.createPost).toHaveBeenCalledWith(
      expect.objectContaining({
        saveAsDraft: true,
        scheduledAt: '2027-01-04T09:00:00.000Z',
      })
    );
  });

  it('refuses --repeat with --draft', async () => {
    await expect(
      run(['post', 'create', '-t', 'hi', '-a', 'tw_4d1b', '--at', '2027-01-04T09:00:00Z', '--repeat', 'DAILY', '--draft'])
    ).rejects.toMatchObject({ exitCode: 5 });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('refuses a misnamed --config key instead of letting the API drop it', async () => {
    await expect(
      run(['post', 'create', '-t', 'hi', '-a', 'ig_7c3e', '--config', 'INSTAGRAM={"post_type":"REEL"}', '--print-body'])
    ).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('Did you mean "postType"'),
    });
    expect(client.listSocialAccounts).not.toHaveBeenCalled();
  });

  it('refuses a misnamed key in a frontmatter platform block', async () => {
    const file = join(workspace, 'bad-config.md');
    writeFileSync(file, ['---', 'accounts: [ig_7c3e]', 'instagram:', '  trial: MANUAL', '---', 'Reel', ''].join('\n'));

    await expect(run(['post', 'create', '--file', file, '--print-body'])).rejects.toMatchObject({ exitCode: 5 });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('refuses a connection id inside a platform config', async () => {
    await expect(run(['post', 'create', '-t', 'hi', '--config', 'YOUTUBE={"connectionId":"yt_1"}', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('fails before the write when an account is not in the workspace', async () => {
    await expect(run(['post', 'create', '-t', 'hi', '-P', 'TWITTER', '-a', 'nope'])).rejects.toMatchObject({ exitCode: 4 });
    expect(client.createPost).not.toHaveBeenCalled();
  });
});

describe('post update', () => {
  it('refuses --media without --platform', async () => {
    await expect(run(['post', 'update', 'post_1', '--media', 'hero.jpg'])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('has no repeat flags', async () => {
    await expect(run(['post', 'update', 'post_1', '--repeat', 'DAILY'])).rejects.toMatchObject({
      code: 'commander.unknownOption',
    });
  });

  it('refuses a file that carries repeat keys', async () => {
    const file = join(workspace, 'update-repeat.md');
    writeFileSync(file, ['---', 'repeat: DAILY', '---', 'New text', ''].join('\n'));

    await expect(run(['post', 'update', 'post_1', '--file', file])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('refuses an update that changes nothing', async () => {
    await expect(run(['post', 'update', 'post_1'])).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  it('carries --document-title into linkedinConfigs with the LinkedIn account', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });

    await run(['post', 'update', 'post_1', '-a', 'li_22aa', '--document-title', 'Renamed deck', '--print-body']);

    expect(stdoutJson().data).toEqual({
      linkedinConnectionIds: ['li_22aa'],
      linkedinConfigs: [{ connectionId: 'li_22aa', documentTitle: 'Renamed deck' }],
    });
  });

  it('resends the current targets with --alt, because the API only saves alt text with them', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      text: 'Launch',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/hero.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'TWITTER',
          status: 'PENDING',
          connectionId: 'tw_4d1b',
          text: 'Short launch',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'INSTAGRAM',
          status: 'PENDING',
          connectionId: 'ig_7c3e',
          instagramPostType: 'FEED',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_3',
          platform: 'FACEBOOK',
          status: 'PENDING',
          pageId: 'fb_page_1',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_4',
          platform: 'TIKTOK',
          status: 'PENDING',
          connectionId: 'tt_1',
          tiktokPrivacyLevel: 'SELF_ONLY',
          tiktokAllowDuet: false,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'The CLI in a dark terminal', '--print-body']);

    expect(client.getPost).toHaveBeenCalledWith('post_1');
    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['The CLI in a dark terminal'],
      platforms: ['TWITTER', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK'],
      twitterConnectionIds: ['tw_4d1b'],
      instagramConnectionIds: ['ig_7c3e'],
      instagramConfigs: [{ connectionId: 'ig_7c3e', postType: 'FEED' }],
      pageIds: ['fb_page_1'],
      tiktokConnectionIds: ['tt_1'],
      tiktokConfigs: [{ connectionId: 'tt_1', privacyLevel: 'SELF_ONLY', allowDuet: false }],
      platformTexts: [{ platform: 'TWITTER', text: 'Short launch' }],
    });
  });

  const postWithTikTok = () => ({
    id: 'post_1',
    status: 'SCHEDULED' as const,
    contentType: 'VIDEO' as const,
    timezone: 'UTC',
    mediaUrls: ['https://cdn/clip.mp4'],
    platforms: [
      {
        ...PLATFORM_ROW_DEFAULTS,
        id: 'pp_1',
        platform: 'TIKTOK' as const,
        status: 'PENDING' as const,
        connectionId: 'tt_1',
        tiktokPrivacyLevel: 'SELF_ONLY',
        tiktokAllowDuet: false,
        mediaUrls: [],
        mediaAltTexts: [],
        previewUrls: [],
        createdAt: '',
        updatedAt: '',
      },
    ],
    createdAt: '',
    updatedAt: '',
    userId: 'u',
    mediaRetained: true,
    labels: [],
  });

  it("changes one platform's settings on the post's own account without resending the targets", async () => {
    vi.mocked(client.getPost).mockResolvedValue(postWithTikTok());

    await run(['post', 'update', 'post_1', '--tiktok-privacy', 'PUBLIC_TO_EVERYONE', '--print-body']);

    expect(stdoutJson().data).toEqual({
      tiktokConfigs: [{ connectionId: 'tt_1', privacyLevel: 'PUBLIC_TO_EVERYONE' }],
    });
  });

  it('merges a per-platform flag into the stored config when --alt resends the targets', async () => {
    vi.mocked(client.getPost).mockResolvedValue(postWithTikTok());

    await run(['post', 'update', 'post_1', '--alt', 'Cover frame', '--tiktok-privacy', 'PUBLIC_TO_EVERYONE', '--print-body']);

    expect(client.getPost).toHaveBeenCalledTimes(1);
    expect(stdoutJson().data).toMatchObject({
      platforms: ['TIKTOK'],
      tiktokConfigs: [{ connectionId: 'tt_1', privacyLevel: 'PUBLIC_TO_EVERYONE', allowDuet: false }],
    });
  });

  it('refuses a per-platform flag for a platform the post does not publish to', async () => {
    vi.mocked(client.getPost).mockResolvedValue(postWithTikTok());

    await expect(run(['post', 'update', 'post_1', '--pinterest-board', '549755885176'])).rejects.toMatchObject({ exitCode: 5 });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('reads alt text from a file for an update', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'DRAFT',
      contentType: 'IMAGE',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/hero.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'LINKEDIN',
          status: 'PENDING',
          connectionId: 'li_22aa',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });
    const file = join(workspace, 'update-alt.md');
    writeFileSync(file, ['---', 'alt: ["A chart going up"]', '---', ''].join('\n'));

    await run(['post', 'update', 'post_1', '--file', file, '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      mediaAltTexts: ['A chart going up'],
      platforms: ['LINKEDIN'],
      linkedinConnectionIds: ['li_22aa'],
    });
  });

  it('keeps --alt with a new target set instead of fetching the post', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });

    await run(['post', 'update', 'post_1', '-P', 'TWITTER', '-a', 'tw_4d1b', '--alt', 'Hero', '--yes', '--print-body']);

    expect(client.getPost).not.toHaveBeenCalled();
    expect(stdoutJson().data).toMatchObject({
      platforms: ['TWITTER'],
      twitterConnectionIds: ['tw_4d1b'],
      mediaAltTexts: ['Hero'],
    });
  });

  it('refuses --alt with --account but no --platform', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });

    await expect(run(['post', 'update', 'post_1', '-a', 'tw_4d1b', '--alt', 'Hero', '--print-body'])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('sends only the fields that were given', async () => {
    vi.mocked(client.updatePost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'TEXT',
      timezone: 'UTC',
      mediaUrls: [],
      platforms: [],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '-t', 'new text']);

    expect(client.updatePost).toHaveBeenCalledWith('post_1', {
      text: 'new text',
    });
  });
});

describe('post delete', () => {
  it('deletes without a prompt under --yes', async () => {
    vi.mocked(client.deletePost).mockResolvedValue({ deleted: true });

    await run(['post', 'delete', 'post_1', '--yes']);

    expect(client.deletePost).toHaveBeenCalledWith('post_1');
    expect(stdoutJson()).toMatchObject({ ok: true, command: 'post.delete' });
  });
});

describe('post publish', () => {
  it('sends the resolved timezone and schedule', async () => {
    vi.mocked(client.publishDraft).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      isScheduled: true,
      scheduledAt: '2026-09-20T09:00:00.000Z',
      awaitingApproval: false,
    });

    await run(['post', 'publish', 'post_1', '--at', '2026-09-20T09:00:00Z']);

    expect(client.publishDraft).toHaveBeenCalledWith('post_1', {
      timezone: 'UTC',
      scheduledAt: '2026-09-20T09:00:00.000Z',
    });
  });

  it('sends publishNow with --now', async () => {
    vi.mocked(client.publishDraft).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: ['TWITTER'],
      isScheduled: false,
      awaitingApproval: false,
    });

    await run(['post', 'publish', 'post_1', '--now']);

    expect(vi.mocked(client.publishDraft).mock.calls.at(-1)).toStrictEqual(['post_1', { timezone: 'UTC', publishNow: true }]);
  });

  it('sends neither scheduledAt nor publishNow without a flag, so the planned date decides', async () => {
    vi.mocked(client.publishDraft).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      isScheduled: true,
      scheduledAt: '2026-09-20T09:00:00.000Z',
      awaitingApproval: false,
    });

    await run(['post', 'publish', 'post_1']);

    expect(vi.mocked(client.publishDraft).mock.calls.at(-1)).toStrictEqual(['post_1', { timezone: 'UTC' }]);
  });

  it('says the draft waits for approval instead of claiming it was scheduled', async () => {
    setOutputMode('human');
    const warnings: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      warnings.push(String(chunk));
      return true;
    });
    vi.mocked(client.publishDraft).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      isScheduled: false,
      scheduledAt: '2026-09-20T09:00:00.000Z',
      awaitingApproval: true,
    } as never);

    await run(['post', 'publish', 'post_1']);

    expect(written.join('')).not.toMatch(/Scheduled|Publishing/);
    expect(warnings.join('')).toContain('approve');
  });

  it('refuses --at with --now', async () => {
    vi.mocked(client.publishDraft).mockClear();

    await expect(run(['post', 'publish', 'post_1', '--at', '2026-09-20T09:00:00Z', '--now'])).rejects.toMatchObject({
      exitCode: 2,
      message: 'Pass --at or --now, not both.',
    });
    expect(client.publishDraft).not.toHaveBeenCalled();
  });
});

describe('post unschedule', () => {
  it('unschedules the post and reports it as a draft', async () => {
    vi.mocked(client.unschedulePost).mockResolvedValue({
      id: 'post_1',
      status: 'DRAFT',
      contentType: 'TEXT',
      timezone: 'UTC',
      mediaUrls: [],
      platforms: [],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'unschedule', 'post_1']);

    expect(client.unschedulePost).toHaveBeenCalledWith('post_1');
    expect(stdoutJson()).toMatchObject({
      ok: true,
      command: 'post.unschedule',
      data: { id: 'post_1', status: 'DRAFT' },
    });
  });
});

describe('post retry', () => {
  it('collects the failed platform ids with --failed', async () => {
    vi.mocked(client.listPostResults).mockResolvedValue({
      postId: 'post_1',
      status: 'PARTIAL_FAILURE',
      results: [
        { platformId: 'pp_1', platform: 'TWITTER', status: 'PUBLISHED', publishManually: false, editableFields: [] },
        { platformId: 'pp_2', platform: 'LINKEDIN', status: 'FAILED', publishManually: false, editableFields: [] },
      ],
    });
    vi.mocked(client.retryFailedPlatforms).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: ['LINKEDIN'],
      isScheduled: false,
    });

    await run(['post', 'retry', 'post_1', '--failed']);

    expect(client.retryFailedPlatforms).toHaveBeenCalledWith('post_1', {
      platformIds: ['pp_2'],
    });
  });

  it('retries every failed platform when no flag is given', async () => {
    vi.mocked(client.retryFailedPlatforms).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: ['LINKEDIN', 'BLUESKY'],
      isScheduled: false,
    } as never);

    await run(['post', 'retry', 'post_1']);

    expect(client.retryFailedPlatforms).toHaveBeenCalledWith('post_1', {});
  });

  it('sends platform names alongside ids', async () => {
    vi.mocked(client.retryFailedPlatforms).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: ['BLUESKY'],
      isScheduled: false,
    } as never);

    await run(['post', 'retry', 'post_1', '--platform-id', 'pp_2', '-P', 'bluesky']);

    expect(client.retryFailedPlatforms).toHaveBeenCalledWith('post_1', {
      platformIds: ['pp_2', 'BLUESKY'],
    });
  });
});

describe('post bulk', () => {
  const csvPath = (contents: string): string => {
    const path = join(workspace, `bulk-${Math.random().toString(16).slice(2)}.csv`);
    writeFileSync(path, contents);
    return path;
  };

  it('validates every row and builds one request per chunk', async () => {
    const path = csvPath(['text,scheduledAt', 'First post,2026-09-19T09:00:00Z', 'Second post,2026-09-20T09:00:00Z', ''].join('\n'));

    await run(['post', 'bulk', '--csv', path, '-P', 'TWITTER', '--print-body']);

    const batches = stdoutJson().data as Record<string, unknown>[];
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({
      platforms: ['TWITTER'],
      timezone: 'UTC',
    });
    expect(batches[0].posts).toHaveLength(2);
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('refuses DOCUMENT rows and config_LINKEDIN, before sending anything', async () => {
    for (const rows of [
      ['text,scheduledAt,contentType,media', 'Deck,2026-09-19T09:00:00Z,DOCUMENT,https://cdn/deck.pdf'],
      ['text,scheduledAt,media', 'Report,2026-09-20T09:00:00Z,https://cdn/report.docx'],
      ['text,scheduledAt,config_LINKEDIN', 'Deck,2026-09-19T09:00:00Z,"{""documentTitle"":""Q3 deck""}"'],
    ]) {
      const path = csvPath([...rows, ''].join('\n'));

      await expect(run(['post', 'bulk', '--csv', path, '-P', 'LINKEDIN'])).rejects.toMatchObject({
        exitCode: 5,
      });
    }
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('sends config_TWITTER as twitterConfigs, so bulk X posts carry quotes and the AI label', async () => {
    const path = csvPath(
      ['text,scheduledAt,config_TWITTER', 'Quote,2026-09-19T09:00:00Z,"{""quoteOf"":""1850000000000000000"",""aiGenerated"":true}"', ''].join('\n')
    );

    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });

    await run(['post', 'bulk', '--csv', path, '-a', 'tw_4d1b', '--print-body']);

    expect(stdoutJson().data).toMatchObject([
      {
        twitterConfigs: [
          {
            connectionId: 'tw_4d1b',
            quoteOf: '1850000000000000000',
            aiGenerated: true,
          },
        ],
      },
    ]);
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('refuses a --dir post with a LinkedIn document title', async () => {
    const dir = mkdtempSync(join(workspace, 'posts-'));
    writeFileSync(
      join(dir, '01.md'),
      ['---', 'at: 2026-09-19T09:00:00Z', 'type: DOCUMENT', 'documentTitle: Launch deck', '---', 'Deck', ''].join('\n')
    );

    await expect(run(['post', 'bulk', '--dir', dir, '-P', 'LINKEDIN'])).rejects.toMatchObject({
      exitCode: 5,
    });
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('infers the content type of a --dir post from its media', async () => {
    const dir = mkdtempSync(join(workspace, 'posts-'));
    writeFileSync(join(dir, '01.md'), ['---', 'at: 2026-09-19T09:00:00Z', 'media: [https://cdn/clip.mp4]', '---', 'Clip', ''].join('\n'));
    writeFileSync(
      join(dir, '02.md'),
      ['---', 'at: 2026-09-20T09:00:00Z', 'media: [https://cdn/a.png, https://cdn/b.png]', '---', 'Pair', ''].join('\n')
    );
    writeFileSync(join(dir, '03.md'), ['---', 'at: 2026-09-21T09:00:00Z', '---', 'Words', ''].join('\n'));

    await run(['post', 'bulk', '--dir', dir, '-P', 'TWITTER', '--print-body']);

    const [batch] = stdoutJson().data as { posts: { contentType: string }[] }[];
    expect(batch?.posts.map((item) => item.contentType)).toEqual(['VIDEO', 'CAROUSEL', 'TEXT']);
  });

  it('refuses a --dir post with a misnamed config key', async () => {
    const dir = mkdtempSync(join(workspace, 'posts-'));
    writeFileSync(join(dir, '01.md'), ['---', 'at: 2026-09-19T09:00:00Z', 'youtube:', '  title: Launch', '---', 'Clip', ''].join('\n'));

    await expect(run(['post', 'bulk', '--dir', dir, '-P', 'YOUTUBE'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('01.md'),
    });
  });

  it('reads an alt column aligned with media', async () => {
    const path = csvPath(['text,scheduledAt,media,alt', 'Pair,2026-09-19T09:00:00Z,https://cdn/a.png;https://cdn/b.png,First;Second', ''].join('\n'));

    await run(['post', 'bulk', '--csv', path, '-P', 'TWITTER', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      contentType: 'CAROUSEL',
      mediaUrls: ['https://cdn/a.png', 'https://cdn/b.png'],
      mediaAltTexts: ['First', 'Second'],
    });
  });

  it('refuses more alt texts than media files in a row', async () => {
    const path = csvPath(['text,scheduledAt,media,alt', 'One,2026-09-19T09:00:00Z,https://cdn/a.png,First;Second', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TWITTER'])).rejects.toMatchObject({ exitCode: 5 });
  });

  it('refuses a misnamed key in a config column with its row number', async () => {
    const path = csvPath(['text,scheduledAt,config_TIKTOK', 'Clip,2026-09-19T09:00:00Z,"{""privacy"":""SELF_ONLY""}"', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TIKTOK'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringMatching(/^Row 2: Unknown TIKTOK config key "privacy"\. Did you mean "privacyLevel"\?/),
    });
  });

  it('refuses a --dir post with repeat keys', async () => {
    const dir = mkdtempSync(join(workspace, 'posts-'));
    writeFileSync(join(dir, '01.md'), ['---', 'at: 2027-01-04T09:00:00Z', 'repeat: WEEKLY', '---', 'Tip', ''].join('\n'));

    await expect(run(['post', 'bulk', '--dir', dir, '-P', 'TWITTER'])).rejects.toMatchObject({
      exitCode: 5,
    });
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('refuses an unknown column instead of dropping it', async () => {
    const path = csvPath(['text,scheduledAt,nonsense', 'a,2026-09-19T09:00:00Z,b', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TWITTER'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('refuses a row whose date does not parse, before sending anything', async () => {
    const path = csvPath(['text,scheduledAt', 'a,2026-09-31T99:00:00Z', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TWITTER'])).rejects.toMatchObject({
      exitCode: 5,
    });
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });

  it('reports a per-row failure with its row number and exits non-zero', async () => {
    const path = csvPath(['text,scheduledAt', 'a,2026-09-19T09:00:00Z', 'b,2026-09-20T09:00:00Z', ''].join('\n'));

    vi.mocked(client.bulkSchedulePosts).mockResolvedValue({
      totalScheduled: 1,
      totalFailed: 1,
      results: [
        { success: true, postId: 'post_1', isScheduled: true },
        {
          success: false,
          isScheduled: false,
          errorMessage: 'account disconnected',
        },
      ],
    });

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TWITTER'])).rejects.toMatchObject({
      exitCode: 1,
    });

    expect(stdoutJson().meta).toMatchObject({
      total: 2,
      scheduled: 1,
      failed: 1,
    });
  });

  it('counts rows sent for approval apart from the scheduled ones', async () => {
    const path = csvPath(['text,scheduledAt', 'a,2026-09-19T09:00:00Z', 'b,2026-09-20T09:00:00Z', ''].join('\n'));

    vi.mocked(client.bulkSchedulePosts).mockResolvedValue({
      totalScheduled: 2,
      totalFailed: 0,
      results: [
        { success: true, postId: 'post_1', isScheduled: false, scheduledAt: '2026-09-19T09:00:00.000Z' },
        { success: true, postId: 'post_2', isScheduled: false, scheduledAt: '2026-09-20T09:00:00.000Z' },
      ],
    });

    await run(['post', 'bulk', '--csv', path, '-P', 'TWITTER']);

    expect(stdoutJson().meta).toMatchObject({ total: 2, scheduled: 0, awaitingApproval: 2, failed: 0 });
  });

  it('refuses more than one source', async () => {
    await expect(run(['post', 'bulk', '--csv', 'a.csv', '--dir', './posts'])).rejects.toMatchObject({ exitCode: 2 });
  });
});

describe('post watch', () => {
  it('exits 1 when a platform ends FAILED', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'PUBLISHING',
      contentType: 'TEXT',
      timezone: 'UTC',
      mediaUrls: [],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'TWITTER',
          status: 'PENDING',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'LINKEDIN',
          status: 'PENDING',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    vi.mocked(client.listPostResults).mockResolvedValue({
      postId: 'post_1',
      status: 'PARTIAL_FAILURE',
      results: [
        {
          platformId: 'pp_1',
          platform: 'TWITTER',
          status: 'PUBLISHED',
          platformPostId: '1836',
          publishManually: false,
          editableFields: [],
        },
        {
          platformId: 'pp_2',
          platform: 'LINKEDIN',
          status: 'FAILED',
          errorMessage: 'token expired',
          publishManually: false,
          editableFields: [],
        },
      ],
    });

    await expect(run(['post', 'watch', 'post_1'])).rejects.toMatchObject({
      exitCode: 1,
    });

    expect(stdoutJson().meta).toMatchObject({ published: 1, failed: 1 });
  });

  it('exits 0 when every platform published', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_2',
      status: 'PUBLISHING',
      contentType: 'TEXT',
      timezone: 'UTC',
      mediaUrls: [],
      platforms: [],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    vi.mocked(client.listPostResults).mockResolvedValue({
      postId: 'post_2',
      status: 'COMPLETED',
      results: [{ platformId: 'pp_1', platform: 'TWITTER', status: 'PUBLISHED', publishManually: false, editableFields: [] }],
    });

    await run(['post', 'watch', 'post_2']);

    expect(stdoutJson().meta).toMatchObject({
      published: 1,
      failed: 0,
      reason: 'until',
    });
  });

  it('refuses a timeout that is not a duration', async () => {
    await expect(run(['post', 'watch', 'post_1', '--timeout', 'soon'])).rejects.toMatchObject({
      exitCode: 2,
    });
  });
});

describe('per-platform options on create, update and bulk', () => {
  const withNewPlatforms: SocialAccount[] = [
    ...accounts,
    {
      id: 'gbp_1',
      platform: 'GOOGLE_BUSINESS',
      displayName: 'Acme Bakery, Main St',
      username: '',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'fb_1',
      platform: 'FACEBOOK',
      displayName: 'Acme Page',
      username: '',
      avatarUrl: '',
      status: 'active',
      pageId: '102938',
    },
    {
      id: 'tg_1',
      platform: 'TELEGRAM',
      displayName: 'Acme News',
      username: 'acmenews',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'tb_1',
      platform: 'TUMBLR',
      displayName: 'Acme Studio',
      username: 'acmestudio',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'wp_1',
      platform: 'WORDPRESS',
      displayName: 'Acme Blog',
      username: '',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'yt_1',
      platform: 'YOUTUBE',
      displayName: 'Acme Channel',
      username: 'acme',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'th_1',
      platform: 'THREADS',
      displayName: 'Acme',
      username: 'acme',
      avatarUrl: '',
      status: 'active',
    },
    {
      id: 'pin_1',
      platform: 'PINTEREST',
      displayName: 'Acme Pins',
      username: 'acmepins',
      avatarUrl: '',
      status: 'active',
    },
  ];

  const csvPath = (contents: string): string => {
    const path = join(workspace, `bulk-${Math.random().toString(16).slice(2)}.csv`);
    writeFileSync(path, contents);
    return path;
  };

  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: withNewPlatforms,
    });
  });

  it('builds a Google Business Profile offer from the --gbp flags', async () => {
    await run([
      'post',
      'create',
      '-t',
      '20% off all week',
      '-a',
      'gbp_1',
      '--gbp-topic',
      'offer',
      '--gbp-cta',
      'SHOP',
      '--gbp-cta-url',
      'https://acme.test/shop',
      '--gbp-event-title',
      'Autumn sale',
      '--gbp-event-start',
      '2026-10-20',
      '--gbp-event-end',
      '2026-10-27',
      '--gbp-coupon',
      'AUTUMN20',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['GOOGLE_BUSINESS'],
      googleBusinessConnectionIds: ['gbp_1'],
      googleBusinessConfigs: [
        {
          connectionId: 'gbp_1',
          topicType: 'OFFER',
          callToActionType: 'SHOP',
          callToActionUrl: 'https://acme.test/shop',
          eventTitle: 'Autumn sale',
          eventStart: '2026-10-20',
          eventEnd: '2026-10-27',
          offerCouponCode: 'AUTUMN20',
        },
      ],
    });
  });

  it('sends Instagram and Facebook story, collaborator, audio and background options', async () => {
    await run([
      'post',
      'create',
      '-t',
      'New reel',
      '-a',
      'ig_7c3e',
      '-a',
      'fb_1',
      '-m',
      'https://cdn/reel.mp4',
      '--ig-type',
      'REEL',
      '--ig-share-to-story',
      '--ig-collaborator',
      '@ada',
      '--ig-collaborator',
      'grace',
      '--ig-user-tag',
      '@ada:0.5,0.25',
      '--ig-user-tag',
      'grace',
      '--ig-ai-generated',
      '--ig-audio',
      '901',
      '--ig-audio-volume',
      '40',
      '--fb-share-to-story',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      instagramConfigs: [
        {
          connectionId: 'ig_7c3e',
          postType: 'REEL',
          shareToStory: true,
          collaborators: ['ada', 'grace'],
          userTags: [{ username: 'ada', x: 0.5, y: 0.25 }, { username: 'grace' }],
          aiGenerated: true,
          audio: { audioId: '901', audioVolume: 40 },
        },
      ],
      facebookConfigs: [{ pageId: 'fb_1', shareToStory: true }],
    });
  });

  it('refuses an --ig-user-tag with a malformed or out of range position', async () => {
    const base = ['post', 'create', '-t', 'Hi', '-a', 'ig_7c3e', '--print-body'];
    await expect(run([...base, '--ig-user-tag', 'ada:0.5'])).rejects.toMatchObject({ exitCode: 2 });
    await expect(run([...base, '--ig-user-tag', 'ada:left,top'])).rejects.toMatchObject({ exitCode: 2 });
    await expect(run([...base, '--ig-user-tag', 'ada:1.2,0.5'])).rejects.toMatchObject({ exitCode: 5 });
  });

  it('sends the YouTube altered or synthetic content label from --yt-ai-generated', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Launch video',
      '-a',
      'yt_1',
      '-m',
      'https://cdn/launch.mp4',
      '--yt-title',
      'Launch',
      '--yt-ai-generated',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', videoTitle: 'Launch', aiGenerated: true }],
    });
  });

  it('asks YouTube to publish the video itself from --yt-schedule-on-youtube', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Launch video',
      '-a',
      'yt_1',
      '-m',
      'https://cdn/launch.mp4',
      '-s',
      '2026-10-19T09:00:00Z',
      '--yt-schedule-on-youtube',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', scheduleOnYouTube: true }],
    });
  });

  it('reads scheduleOnYouTube from a YouTube block in --dir files', async () => {
    const dir = mkdtempSync(join(workspace, 'youtube-'));
    writeFileSync(
      join(dir, '01.md'),
      [
        '---',
        'at: 2026-10-19T09:00:00Z',
        'media: https://cdn/launch.mp4',
        'youtube:',
        '  videoTitle: Launch',
        '  scheduleOnYouTube: true',
        '---',
        'Launch video',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--dir', dir, '-a', 'yt_1', '--print-body']);

    expect(stdoutJson().data).toMatchObject([
      {
        youtubeConfigs: [
          {
            connectionId: 'yt_1',
            videoTitle: 'Launch',
            scheduleOnYouTube: true,
          },
        ],
      },
    ]);
  });

  it('sends the Facebook AI label from --fb-ai-generated', async () => {
    await run([
      'post',
      'create',
      '-t',
      'New reel',
      '-a',
      'fb_1',
      '-m',
      'https://cdn/reel.mp4',
      '--config',
      'FACEBOOK={"postType":"REEL"}',
      '--fb-share-to-story',
      '--fb-ai-generated',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      facebookConfigs: [
        {
          pageId: 'fb_1',
          postType: 'REEL',
          shareToStory: true,
          aiGenerated: true,
        },
      ],
    });
  });

  it('sends the Pinterest board section and the AI-generated person label from their flags', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Made with AI',
      '-a',
      'pin_1',
      '-m',
      'https://cdn/art.jpg',
      '--pinterest-board',
      'board_1',
      '--pinterest-board-section-name',
      ' Spring ',
      '--pinterest-ai-generated-person',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      pinterestConfigs: [
        {
          connectionId: 'pin_1',
          boardId: 'board_1',
          boardSectionName: 'Spring',
          aiGeneratedPerson: true,
        },
      ],
    });

    await expect(
      run([
        'post',
        'create',
        '-t',
        'Hi',
        '-a',
        'pin_1',
        '-m',
        'https://cdn/art.jpg',
        '--pinterest-board-section',
        'section_1',
        '--pinterest-board-section-name',
        'Spring',
        '--print-body',
      ])
    ).rejects.toMatchObject({ exitCode: 5 });

    await expect(
      run([
        'post',
        'create',
        '-t',
        'Hi',
        '-a',
        'pin_1',
        '-m',
        'https://cdn/art.jpg',
        '--pinterest-board-section-name',
        'x'.repeat(181),
        '--print-body',
      ])
    ).rejects.toMatchObject({
      message: expect.stringContaining('the limit is 180'),
    });
  });

  it('sends the X, Threads and Pinterest AI labels from their flags', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Made with AI',
      '-a',
      'tw_4d1b',
      '-a',
      'th_1',
      '-a',
      'pin_1',
      '-m',
      'https://cdn/art.jpg',
      '--pinterest-board',
      'board_1',
      '--x-ai-generated',
      '--threads-ai-generated',
      '--pinterest-ai-generated',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      twitterConfigs: [{ connectionId: 'tw_4d1b', aiGenerated: true }],
      threadsConfigs: [{ connectionId: 'th_1', aiGenerated: true }],
      pinterestConfigs: [{ connectionId: 'pin_1', boardId: 'board_1', aiGenerated: true }],
    });
  });

  it('resends the X and Threads AI labels a post already has', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'TEXT',
      text: 'Made with AI',
      timezone: 'UTC',
      mediaUrls: [],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'TWITTER',
          status: 'PENDING',
          connectionId: 'tw_4d1b',
          twitterAiGenerated: true,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'THREADS',
          status: 'PENDING',
          connectionId: 'th_1',
          threadsAiGenerated: true,
          threadsTopicTag: 'Coffee',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'AI art', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      twitterConfigs: [{ connectionId: 'tw_4d1b', aiGenerated: true }],
      threadsConfigs: [{ connectionId: 'th_1', aiGenerated: true, topicTag: 'Coffee' }],
    });
  });

  it('sends --threads-topic as the trimmed Threads topicTag', async () => {
    await run(['post', 'create', '-t', 'Morning brew', '-a', 'th_1', '--threads-topic', ' Coffee ', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      threadsConfigs: [{ connectionId: 'th_1', topicTag: 'Coffee' }],
    });
  });

  it.each(['Coffee.Tea', 'Coffee & Tea', 'x'.repeat(51)])('refuses the Threads topic %s before calling the API', async (topic) => {
    await expect(run(['post', 'create', '-t', 'Morning brew', '-a', 'th_1', '--threads-topic', topic, '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('sends a link card URL from --fb-link and --li-link', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Our pricing changed',
      '-a',
      'fb_1',
      '-a',
      'li_22aa',
      '--fb-link',
      ' https://acme.test/pricing?utm_source=facebook ',
      '--li-link',
      'https://acme.test/pricing?utm_source=linkedin',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      facebookConfigs: [{ pageId: 'fb_1', link: 'https://acme.test/pricing?utm_source=facebook' }],
      linkedinConfigs: [{ connectionId: 'li_22aa', link: 'https://acme.test/pricing?utm_source=linkedin' }],
    });
  });

  it('builds a Facebook link carousel from --fb-card, implying the carousel layout', async () => {
    await run([
      'post',
      'create',
      '-t',
      'New arrivals',
      '-a',
      'fb_1',
      '-m',
      'https://cdn/a.png',
      '-m',
      'https://cdn/b.png',
      '--fb-card',
      'https://acme.test/shoes|Shoes|Spring range, 20% off',
      '--fb-card',
      'https://acme.test/bags||Leather | canvas',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      facebookConfigs: [
        {
          pageId: 'fb_1',
          imageLayout: 'CAROUSEL',
          carouselCards: [
            {
              link: 'https://acme.test/shoes',
              title: 'Shoes',
              description: 'Spring range, 20% off',
            },
            { link: 'https://acme.test/bags', description: 'Leather | canvas' },
          ],
        },
      ],
    });
  });

  it('sends --fb-layout grid and refuses it next to --fb-card, an unknown layout, or a card with no link', async () => {
    await run(['post', 'create', '-t', 'Hi', '-a', 'fb_1', '-m', 'https://cdn/a.png', '--fb-layout', 'grid', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      facebookConfigs: [{ pageId: 'fb_1', imageLayout: 'GRID' }],
    });

    const base = ['post', 'create', '-t', 'Hi', '-a', 'fb_1', '--print-body'];
    await expect(run([...base, '--fb-layout', 'grid', '--fb-card', 'https://acme.test'])).rejects.toMatchObject({
      exitCode: 2,
    });
    await expect(run([...base, '--fb-layout', 'stack'])).rejects.toMatchObject({
      exitCode: 2,
    });
    await expect(run([...base, '--fb-card', '|Title only'])).rejects.toMatchObject({ exitCode: 2 });
  });

  it('refuses more than 5 Facebook carousel cards', async () => {
    const cards = Array.from({ length: 6 }, (_, index) => ['--fb-card', `https://acme.test/${index}`]).flat();
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'fb_1', ...cards, '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('refuses audio details without --ig-audio', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'ig_7c3e', '--ig-audio-title', 'Sunrise', '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  it('sends first comments, per-platform thumbnails, aspect ratios and keep links', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Read more at example.com',
      '-a',
      'tw_4d1b',
      '-a',
      'li_22aa',
      '--first-comment',
      'TWITTER=Thread below = more',
      '--first-comment',
      'li=Questions welcome',
      '--x-keep-links',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      twitterKeepLinks: true,
      firstComments: [
        { platform: 'TWITTER', text: 'Thread below = more' },
        { platform: 'LINKEDIN', text: 'Questions welcome' },
      ],
    });

    written = [];
    await run([
      'post',
      'create',
      '-t',
      'Clip',
      '-a',
      'ig_7c3e',
      '-a',
      'li_22aa',
      '-m',
      'https://cdn/clip.mp4',
      '--thumbnail-for',
      'LINKEDIN=https://cdn/li.png',
      '--thumbnail-ms-for',
      'INSTAGRAM=2500',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platformThumbnails: [
        { platform: 'LINKEDIN', thumbnailUrl: 'https://cdn/li.png' },
        { platform: 'INSTAGRAM', thumbnailTimestampMs: 2500 },
      ],
    });

    written = [];
    await run([
      'post',
      'create',
      '-t',
      'Photo',
      '-a',
      'ig_7c3e',
      '-m',
      'https://cdn/a.png',
      '--aspect-ratio',
      'INSTAGRAM=portrait',
      '--fit',
      'INSTAGRAM=pad',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platformAspectRatios: [{ platform: 'INSTAGRAM', aspectRatio: 'PORTRAIT', fit: 'PAD' }],
    });
  });

  it('sends an Instagram first comment', async () => {
    await run(['post', 'create', '-t', 'Hi', '-a', 'ig_7c3e', '-m', 'https://cdn/a.png', '--first-comment', 'INSTAGRAM=Link in bio', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      firstComments: [{ platform: 'INSTAGRAM', text: 'Link in bio' }],
    });
  });

  it('sends a first comment delay with the comment of its platform', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Hi',
      '-a',
      'tw_4d1b',
      '-a',
      'li_22aa',
      '--first-comment',
      'TWITTER=Reply',
      '--first-comment',
      'LINKEDIN=Comment',
      '--first-comment-delay',
      'li=90',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      firstComments: [
        { platform: 'TWITTER', text: 'Reply' },
        { platform: 'LINKEDIN', text: 'Comment', delayMinutes: 90 },
      ],
    });
    expect((stdoutJson().data as { firstComments: object[] }).firstComments[0]).not.toHaveProperty('delayMinutes');
  });

  it('refuses a first comment delay without a comment, out of range or not a whole number', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--first-comment-delay', 'TWITTER=30', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
    await expect(
      run([
        'post',
        'create',
        '-t',
        'Hi',
        '-a',
        'tw_4d1b',
        '--first-comment',
        'TWITTER=Reply',
        '--first-comment-delay',
        'TWITTER=10081',
        '--print-body',
      ])
    ).rejects.toMatchObject({ exitCode: 5 });
    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--first-comment', 'TWITTER=Reply', '--first-comment-delay', 'TWITTER=1.5', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('refuses a first comment on a platform without one, Telegram included', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'ig_7c3e', '--first-comment', 'TIKTOK=hi', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tg_1', '--first-comment', 'TELEGRAM=hi', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('sends a Telegram chat as telegramConnectionIds, picked by account, platform or alias', async () => {
    await run(['post', 'create', '-t', 'Hi', '-a', 'tg_1', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      platforms: ['TELEGRAM'],
      telegramConnectionIds: ['tg_1'],
    });

    written = [];
    await run(['post', 'create', '-t', 'Hi', '-P', 'tg', '-a', 'tg_1', '--print-body']);
    expect(stdoutJson().data).toMatchObject({ platforms: ['TELEGRAM'] });
  });

  it('takes a thumbnail image or a frame for a Telegram video', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Clip',
      '-a',
      'tg_1',
      '-m',
      'https://cdn.example/clip.mp4',
      '--thumbnail-for',
      'TELEGRAM=https://cdn.example/cover.jpg',
      '--print-body',
    ]);
    expect(stdoutJson().data).toMatchObject({
      contentType: 'VIDEO',
      telegramConnectionIds: ['tg_1'],
      platformThumbnails: [{ platform: 'TELEGRAM', thumbnailUrl: 'https://cdn.example/cover.jpg' }],
    });

    written = [];
    await run([
      'post',
      'create',
      '-t',
      'Clip',
      '-a',
      'tg_1',
      '-m',
      'https://cdn.example/clip.mp4',
      '--thumbnail-ms-for',
      'TELEGRAM=1500',
      '--print-body',
    ]);
    expect(stdoutJson().data).toMatchObject({
      platformThumbnails: [{ platform: 'TELEGRAM', thumbnailTimestampMs: 1500 }],
    });
  });

  it('gives one platform its own media and alt texts with --media-for and --alt-for', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Clip',
      '-a',
      'ig_7c3e',
      '-a',
      'li_22aa',
      '-m',
      'https://cdn/long.mp4',
      '--media-for',
      'ig=https://cdn/short.mp4',
      '--alt-for',
      'INSTAGRAM=A cut, with = signs',
      '--thumbnail-ms-for',
      'INSTAGRAM=500',
      '--print-body',
    ]);
    expect(stdoutJson().data).toMatchObject({
      contentType: 'VIDEO',
      mediaUrls: ['https://cdn/long.mp4'],
      platformMedia: [
        {
          platform: 'INSTAGRAM',
          mediaUrls: ['https://cdn/short.mp4'],
          mediaAltTexts: ['A cut, with = signs'],
        },
      ],
      platformThumbnails: [{ platform: 'INSTAGRAM', thumbnailTimestampMs: 500 }],
    });

    written = [];
    await run([
      'post',
      'create',
      '-t',
      'Arrivals',
      '-a',
      'tw_4d1b',
      '-a',
      'ig_7c3e',
      '-m',
      'https://cdn/a.png',
      '-m',
      'https://cdn/b.png',
      '-m',
      'https://cdn/c.png',
      '--media-for',
      'X=https://cdn/x1.png',
      '--media-for',
      'X=https://cdn/x2.png',
      '--alt-for',
      'X=',
      '--alt-for',
      'X=Second',
      '--print-body',
    ]);
    expect(stdoutJson().data).toMatchObject({
      contentType: 'CAROUSEL',
      platformMedia: [
        {
          platform: 'TWITTER',
          mediaUrls: ['https://cdn/x1.png', 'https://cdn/x2.png'],
          mediaAltTexts: ['', 'Second'],
        },
      ],
    });
  });

  it('refuses --media-for without a file, for a platform the post skips, or that does not fit the post', async () => {
    const base = ['post', 'create', '-t', 'Clip', '-a', 'ig_7c3e', '-m', 'https://cdn/long.mp4', '--print-body'];
    await expect(run([...base, '--media-for', 'INSTAGRAM='])).rejects.toMatchObject({ exitCode: 2 });
    await expect(run([...base, '--media-for', 'TWITTER=https://cdn/x.mp4'])).rejects.toMatchObject({ exitCode: 5 });
    await expect(run([...base, '--alt-for', 'INSTAGRAM=No media'])).rejects.toMatchObject({ exitCode: 5 });
    await expect(run([...base, '--media-for', 'INSTAGRAM=https://cdn/a.png'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('must be a video'),
    });
  });

  it('uploads a local --media-for file before the dry run checks the post', async () => {
    const video = join(workspace, 'short.mp4');
    writeFileSync(video, Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]));
    vi.mocked(client.createUploadUrls).mockResolvedValueOnce({
      urls: [
        {
          fileName: 'short.mp4',
          uploadUrl: 'https://upload.test/short.mp4',
          publicUrl: 'https://cdn/short.mp4',
          key: 'k',
          expiresAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 }))
    );
    vi.mocked(client.validatePost).mockResolvedValueOnce({
      valid: true,
      outcome: 'PUBLISH_NOW',
      requiredPermissions: [],
      issues: [],
      accounts: [],
      notChecked: [],
    });

    try {
      await run(['post', 'create', '-t', 'Clip', '-a', 'ig_7c3e', '-m', 'https://cdn/long.mp4', '--media-for', `INSTAGRAM=${video}`, '--dry-run']);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(client.createUploadUrls).toHaveBeenCalledWith({
      files: [{ fileName: 'short.mp4', mimeType: 'video/mp4' }],
    });
    expect(client.validatePost).toHaveBeenCalledWith(
      expect.objectContaining({
        platformMedia: [{ platform: 'INSTAGRAM', mediaUrls: ['https://cdn/short.mp4'] }],
      })
    );
  });

  it('sends platformMedia on update without the targets, and --clear-platform-media as an empty array', async () => {
    await run(['post', 'update', 'post_1', '--media-for', 'INSTAGRAM=https://cdn/short.mp4', '--print-body']);
    expect(stdoutJson().data).toEqual({
      platformMedia: [{ platform: 'INSTAGRAM', mediaUrls: ['https://cdn/short.mp4'] }],
    });

    written = [];
    await run(['post', 'update', 'post_1', '--clear-platform-media', '--print-body']);
    expect(stdoutJson().data).toEqual({ platformMedia: [] });

    const file = join(workspace, 'clear-media.md');
    writeFileSync(file, ['---', 'instagram:', '  media: []', '---', ''].join('\n'));
    written = [];
    await run(['post', 'update', 'post_1', '--file', file, '--print-body']);
    expect(stdoutJson().data).toMatchObject({ platformMedia: [] });

    await expect(
      run(['post', 'update', 'post_1', '--clear-platform-media', '--media-for', 'X=https://cdn/a.png', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('shows a MEDIA column in post get when a platform has its own media', async () => {
    setOutputMode('human');
    const target = {
      status: 'PENDING' as const,
      mediaUrls: [],
      mediaAltTexts: [],
      previewUrls: [],
      createdAt: '2026-10-19T09:00:00Z',
      updatedAt: '2026-10-19T09:00:00Z',
      editableFields: [],
    };
    vi.mocked(client.getPost).mockResolvedValueOnce({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      text: 'Clip',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/long.mp4'],
      platforms: [
        {
          ...target,
          id: 'pp_1',
          platform: 'INSTAGRAM',
          connectionId: 'ig_7c3e',
          mediaOverrideUrls: ['https://cdn/short.mp4'],
        },
        {
          ...target,
          id: 'pp_2',
          platform: 'LINKEDIN',
          connectionId: 'li_22aa',
          mediaOverrideUrls: [],
        },
      ],
      labels: [],
    } as never);

    await run(['post', 'get', 'post_1']);

    const out = written.join('');
    expect(out).toContain('MEDIA');
    expect(out).toContain('own, 1 file');
    expect(out).toMatch(/LINKEDIN.*post/);
  });

  it('sends a Tumblr blog as tumblrConnectionIds with tags, a title and a source link', async () => {
    await run([
      'post',
      'create',
      '-t',
      'New prints',
      '-a',
      'tb_1',
      '--tumblr-tag',
      '#art',
      '--tumblr-tag',
      'Art',
      '--tumblr-tag',
      'risograph prints',
      '--tumblr-title',
      'Studio notes',
      '--tumblr-source-url',
      'https://acme.example/prints',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['TUMBLR'],
      tumblrConnectionIds: ['tb_1'],
      tumblrConfigs: [
        {
          connectionId: 'tb_1',
          tags: ['art', 'risograph prints'],
          title: 'Studio notes',
          sourceUrl: 'https://acme.example/prints',
        },
      ],
    });

    written = [];
    await run(['post', 'create', '-t', 'Hi', '-P', 'tb', '-a', 'tb_1', '--print-body']);
    expect(stdoutJson().data).toMatchObject({ platforms: ['TUMBLR'] });
  });

  it('refuses a Tumblr tag with a comma instead of splitting it', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tb_1', '--tumblr-tag', 'art, prints', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('comma'),
    });
  });

  it('refuses more than 30 Tumblr tags and a Tumblr flag without a Tumblr account', async () => {
    const tags = Array.from({ length: 31 }, (_value, index) => ['--tumblr-tag', `tag${index}`]).flat();
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tb_1', ...tags, '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--tumblr-title', 'Notes', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('sends a WordPress site as wordpressConnectionIds with a title, an excerpt, categories and tags', async () => {
    await run([
      'post',
      'create',
      '-t',
      'We shipped it',
      '-a',
      'wp_1',
      '--wordpress-title',
      'Launch notes',
      '--wordpress-excerpt',
      'What shipped this week',
      '--wordpress-category',
      '12',
      '--wordpress-category',
      '3',
      '--wordpress-tag',
      'release',
      '--wordpress-tag',
      'Q4, 2026',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['WORDPRESS'],
      wordpressConnectionIds: ['wp_1'],
      wordpressConfigs: [
        {
          connectionId: 'wp_1',
          title: 'Launch notes',
          excerpt: 'What shipped this week',
          categoryIds: [12, 3],
          tags: ['release', 'Q4, 2026'],
        },
      ],
    });

    written = [];
    await run(['post', 'create', '-t', 'Hi', '-P', 'wp', '-a', 'wp_1', '--print-body']);
    expect(stdoutJson().data).toMatchObject({ platforms: ['WORDPRESS'] });
  });

  it('sends --wordpress-status as wordpressConfigs[].status and refuses a status WordPress does not take', async () => {
    await run(['post', 'create', '-t', 'Hi', '-a', 'wp_1', '--wordpress-status', 'draft', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      wordpressConfigs: [{ connectionId: 'wp_1', status: 'DRAFT' }],
    });

    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'wp_1', '--wordpress-status', 'live', '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('PUBLISH, DRAFT, PENDING'),
    });
  });

  it('refuses a WordPress category that is not an id and a WordPress flag without a WordPress account', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'wp_1', '--wordpress-category', 'News', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('whole numbers'),
    });
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--wordpress-title', 'Notes', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('sends the YouTube audio language, and null for none', async () => {
    await run(['post', 'create', '-t', 'Hi', '-a', 'yt_1', '-m', 'https://cdn/a.mp4', '--yt-audio-language', 'pt-BR', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', defaultAudioLanguage: 'pt-BR' }],
    });

    written = [];
    await run(['post', 'create', '-t', 'Hi', '-a', 'yt_1', '-m', 'https://cdn/a.mp4', '--yt-audio-language', 'none', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', defaultAudioLanguage: null }],
    });

    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'yt_1', '-m', 'https://cdn/a.mp4', '--yt-audio-language', 'Portuguese', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 5 });
  });

  it('sends a YouTube caption with its language, and nulls for none', async () => {
    const captionUrl = 'https://cdn.example.com/captions.srt';
    const create = ['post', 'create', '-t', 'Hi', '-a', 'yt_1', '-m', 'https://cdn/a.mp4', '--print-body'];

    await run([...create, '--yt-caption-url', captionUrl, '--yt-caption-language', 'en']);
    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', captionUrl, captionLanguage: 'en' }],
    });

    written = [];
    await run([...create, '--yt-caption-url', 'none']);
    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', captionUrl: null, captionLanguage: null }],
    });

    await expect(run([...create, '--yt-caption-url', captionUrl])).rejects.toMatchObject({ exitCode: 5 });
  });

  it('refuses a first comment on Tumblr', async () => {
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tb_1', '--first-comment', 'TUMBLR=hi', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('sends first comments and keep links on update without touching the targets', async () => {
    await run(['post', 'update', 'post_1', '--first-comment', 'TWITTER=Updated reply', '--no-x-keep-links', '--print-body']);

    expect(stdoutJson().data).toEqual({
      twitterKeepLinks: false,
      firstComments: [{ platform: 'TWITTER', text: 'Updated reply' }],
    });
  });

  it('sends a first comment delay on update', async () => {
    await run(['post', 'update', 'post_1', '--first-comment', 'TWITTER=Updated reply', '--first-comment-delay', 'TWITTER=0', '--print-body']);

    expect(stdoutJson().data).toEqual({
      firstComments: [{ platform: 'TWITTER', text: 'Updated reply', delayMinutes: 0 }],
    });
  });

  it('shows when a delayed first comment is due in post get', async () => {
    setOutputMode('human');
    const target = {
      status: 'PUBLISHED' as const,
      mediaUrls: [],
      mediaAltTexts: [],
      previewUrls: [],
      createdAt: '2026-10-19T09:00:00Z',
      updatedAt: '2026-10-19T09:00:00Z',
      editableFields: [],
    };
    vi.mocked(client.getPost).mockResolvedValueOnce({
      id: 'post_1',
      status: 'COMPLETED',
      contentType: 'TEXT',
      text: 'Hi',
      timezone: 'UTC',
      platforms: [
        {
          ...target,
          id: 'pp_1',
          platform: 'LINKEDIN',
          connectionId: 'li_22aa',
          firstComment: 'Later',
          firstCommentStatus: 'PENDING',
          firstCommentDelayMinutes: 120,
          firstCommentDueAt: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
        },
        {
          ...target,
          id: 'pp_2',
          platform: 'TWITTER',
          status: 'PENDING' as const,
          connectionId: 'tw_4d1b',
          firstComment: 'Reply',
          firstCommentStatus: 'PENDING',
          firstCommentDelayMinutes: 30,
        },
      ],
      labels: [],
    } as never);

    await run(['post', 'get', 'post_1']);

    const out = written.join('');
    expect(out).toMatch(/PENDING, due in /);
    expect(out).toContain('PENDING, 30 minutes after the post');
  });

  it('resends one Instagram target with shareToStory, collaborators, the AI label and audio when the post has a story sibling', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      text: 'Reel',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/reel.mp4'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'INSTAGRAM',
          status: 'PENDING',
          connectionId: 'ig_7c3e',
          instagramPostType: 'REEL',
          instagramCollaborators: ['ada'],
          instagramUserTags: [{ username: 'grace', x: 0.5, y: 0.25 }, { username: 'linus' }],
          instagramAiGenerated: true,
          instagramAudioId: '901',
          instagramAudioVolume: 40,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'INSTAGRAM',
          status: 'PENDING',
          connectionId: 'ig_7c3e',
          instagramPostType: 'STORY',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_3',
          platform: 'GOOGLE_BUSINESS',
          status: 'PENDING',
          connectionId: 'gbp_1',
          googleBusinessTopicType: 'STANDARD',
          googleBusinessCallToActionType: 'CALL',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A reel', '--print-body']);

    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['A reel'],
      platforms: ['INSTAGRAM', 'GOOGLE_BUSINESS'],
      instagramConnectionIds: ['ig_7c3e'],
      instagramConfigs: [
        {
          connectionId: 'ig_7c3e',
          postType: 'REEL',
          collaborators: ['ada'],
          userTags: [{ username: 'grace', x: 0.5, y: 0.25 }, { username: 'linus' }],
          aiGenerated: true,
          audio: { audioId: '901', audioVolume: 40 },
          shareToStory: true,
        },
      ],
      googleBusinessConnectionIds: ['gbp_1'],
      googleBusinessConfigs: [
        {
          connectionId: 'gbp_1',
          topicType: 'STANDARD',
          callToActionType: 'CALL',
        },
      ],
    });
  });

  it('resends the YouTube altered or synthetic content label a post already has', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      text: 'Launch video',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/launch.mp4'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'YOUTUBE',
          status: 'PENDING',
          connectionId: 'yt_1',
          youtubeVideoTitle: 'Launch',
          youtubeMadeForKids: false,
          youtubeAiGenerated: true,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'Launch', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['YOUTUBE'],
      youtubeConnectionIds: ['yt_1'],
      youtubeConfigs: [
        {
          connectionId: 'yt_1',
          videoTitle: 'Launch',
          madeForKids: false,
          aiGenerated: true,
        },
      ],
    });
  });

  it('resends the YouTube schedule on YouTube choice a post already has', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      text: 'Launch video',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/launch.mp4'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'YOUTUBE',
          status: 'PENDING',
          connectionId: 'yt_1',
          youtubeScheduleOnYouTube: true,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'Launch', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      youtubeConfigs: [{ connectionId: 'yt_1', scheduleOnYouTube: true }],
    });
  });

  it('resends the Facebook AI label a post already has', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      text: 'New reel',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/reel.mp4'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'FACEBOOK',
          status: 'PENDING',
          pageId: 'fb_1',
          facebookPostType: 'REEL',
          facebookAiGenerated: true,
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A reel', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['FACEBOOK'],
      facebookConfigs: [{ pageId: 'fb_1', postType: 'REEL', aiGenerated: true }],
    });
  });

  it('resends a Facebook carousel layout and its cards', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'CAROUSEL',
      text: 'New arrivals',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png', 'https://cdn/b.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'FACEBOOK',
          status: 'PENDING',
          pageId: 'fb_1',
          facebookPostType: 'FEED',
          facebookImageLayout: 'CAROUSEL',
          facebookCarouselCards: [{ link: 'https://acme.test/shoes', title: 'Shoes' }, { link: 'https://acme.test/bags' }],
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'Shoes', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['FACEBOOK'],
      facebookConfigs: [
        {
          pageId: 'fb_1',
          postType: 'FEED',
          imageLayout: 'CAROUSEL',
          carouselCards: [{ link: 'https://acme.test/shoes', title: 'Shoes' }, { link: 'https://acme.test/bags' }],
        },
      ],
    });
  });

  it('creates a Pinterest post without --pinterest-board and sends the board when the flag is set', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: [
        ...accounts,
        {
          id: 'pin_3c1d',
          platform: 'PINTEREST',
          displayName: 'Acme',
          username: 'acme',
          avatarUrl: '',
          status: 'active',
        },
      ],
    });
    const create = ['post', 'create', '-t', 'Pin', '-a', 'pin_3c1d', '-m', 'https://cdn/a.png', '--print-body'];

    await run(create);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['PINTEREST'],
      pinterestConnectionIds: ['pin_3c1d'],
    });
    expect(stdoutJson().data).not.toHaveProperty('pinterestConfigs');

    written = [];
    await run([...create, '--pinterest-board', '549755885175']);

    expect(stdoutJson().data).toMatchObject({
      pinterestConfigs: [{ connectionId: 'pin_3c1d', boardId: '549755885175' }],
    });
  });

  it('resends a Pinterest title and link when the post has no board', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      text: 'Pin',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'PINTEREST',
          status: 'PENDING',
          connectionId: 'pin_3c1d',
          pinterestTitle: 'Recipe',
          pinterestLink: 'https://acme.example/recipe',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A photo', '--print-body']);

    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['A photo'],
      platforms: ['PINTEREST'],
      pinterestConnectionIds: ['pin_3c1d'],
      pinterestConfigs: [
        {
          connectionId: 'pin_3c1d',
          title: 'Recipe',
          link: 'https://acme.example/recipe',
        },
      ],
    });
  });

  it('resends the Telegram targets of a post along with the others', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'TWITTER',
          status: 'PENDING',
          connectionId: 'tw_4d1b',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'TELEGRAM',
          status: 'PENDING',
          connectionId: 'tg_1',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A photo', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      mediaAltTexts: ['A photo'],
      platforms: ['TWITTER', 'TELEGRAM'],
      twitterConnectionIds: ['tw_4d1b'],
      telegramConnectionIds: ['tg_1'],
    });
  });

  it('resends the Tumblr tags, title and source link of a post', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'TUMBLR',
          status: 'PENDING',
          connectionId: 'tb_1',
          tumblrTags: ['art', 'prints'],
          tumblrTitle: 'Studio notes',
          tumblrSourceUrl: 'https://acme.example/prints',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'TELEGRAM',
          status: 'PENDING',
          connectionId: 'tg_1',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A print', '--print-body']);

    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['A print'],
      platforms: ['TUMBLR', 'TELEGRAM'],
      tumblrConnectionIds: ['tb_1'],
      telegramConnectionIds: ['tg_1'],
      tumblrConfigs: [
        {
          connectionId: 'tb_1',
          tags: ['art', 'prints'],
          title: 'Studio notes',
          sourceUrl: 'https://acme.example/prints',
        },
      ],
    });
  });

  it('resends the WordPress config and the YouTube audio language of a post', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png'],
      platforms: [
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_1',
          platform: 'WORDPRESS',
          status: 'PENDING',
          connectionId: 'wp_1',
          wordpressTitle: 'Launch notes',
          wordpressExcerpt: 'What shipped',
          wordpressCategoryIds: [12],
          wordpressTags: ['release'],
          wordpressStatus: 'PENDING',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
        {
          ...PLATFORM_ROW_DEFAULTS,
          id: 'pp_2',
          platform: 'YOUTUBE',
          status: 'PENDING',
          connectionId: 'yt_1',
          youtubeDefaultAudioLanguage: 'pt-BR',
          youtubeCaptionUrl: 'https://cdn.example.com/captions.srt',
          youtubeCaptionLanguage: 'pt-BR',
          mediaUrls: [],
          mediaAltTexts: [],
          previewUrls: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A photo', '--print-body']);

    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['A photo'],
      platforms: ['WORDPRESS', 'YOUTUBE'],
      wordpressConnectionIds: ['wp_1'],
      youtubeConnectionIds: ['yt_1'],
      wordpressConfigs: [
        {
          connectionId: 'wp_1',
          title: 'Launch notes',
          excerpt: 'What shipped',
          categoryIds: [12],
          tags: ['release'],
          status: 'PENDING',
        },
      ],
      youtubeConfigs: [
        {
          connectionId: 'yt_1',
          defaultAudioLanguage: 'pt-BR',
          captionUrl: 'https://cdn.example.com/captions.srt',
          captionLanguage: 'pt-BR',
        },
      ],
    });
  });

  it('sends a config_WORDPRESS column as the batch wordpressConfigs', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,config_WORDPRESS',
        'Notes,2026-10-19T09:00:00Z,"{""title"":""Launch notes"",""categoryIds"":[12],""tags"":[""release""],""status"":""draft""}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'wp_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      platforms: ['WORDPRESS'],
      wordpressConnectionIds: ['wp_1'],
      wordpressConfigs: [
        {
          connectionId: 'wp_1',
          title: 'Launch notes',
          categoryIds: [12],
          tags: ['release'],
          status: 'DRAFT',
        },
      ],
    });
  });

  it('sends a config_TUMBLR column as the batch tumblrConfigs and refuses a tag with a comma there', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,config_TUMBLR',
        'Prints,2026-10-19T09:00:00Z,"{""tags"":[""#art"",""prints""],""sourceUrl"":""https://acme.example""}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'tb_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      platforms: ['TUMBLR'],
      tumblrConnectionIds: ['tb_1'],
      tumblrConfigs: [
        {
          connectionId: 'tb_1',
          tags: ['art', 'prints'],
          sourceUrl: 'https://acme.example',
        },
      ],
    });

    const commas = csvPath(['text,scheduledAt,config_TUMBLR', 'Prints,2026-10-19T09:00:00Z,"{""tags"":[""art, prints""]}"', ''].join('\n'));
    await expect(run(['post', 'bulk', '--csv', commas, '-a', 'tb_1', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('reads the per-platform CSV columns into each bulk item and GOOGLE_BUSINESS configs into the batch', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,media,firstComment_TWITTER,firstCommentDelay_TWITTER,aspectRatio_INSTAGRAM,fit_INSTAGRAM,text_GOOGLE_BUSINESS,config_GOOGLE_BUSINESS',
        'Photo,2026-10-19T09:00:00Z,https://cdn/a.png,"Reply, with a comma",45,square,pad,Shorter,"{""topicType"":""STANDARD"",""callToActionType"":""CALL""}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'tw_4d1b', '-a', 'ig_7c3e', '-a', 'gbp_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      platforms: ['TWITTER', 'INSTAGRAM', 'GOOGLE_BUSINESS'],
      googleBusinessConnectionIds: ['gbp_1'],
      googleBusinessConfigs: [
        {
          connectionId: 'gbp_1',
          topicType: 'STANDARD',
          callToActionType: 'CALL',
        },
      ],
    });
    expect((batch?.posts as Record<string, unknown>[] | undefined)?.[0]).toMatchObject({
      platformTexts: [{ platform: 'GOOGLE_BUSINESS', text: 'Shorter' }],
      firstComments: [{ platform: 'TWITTER', text: 'Reply, with a comma', delayMinutes: 45 }],
      platformAspectRatios: [{ platform: 'INSTAGRAM', aspectRatio: 'SQUARE', fit: 'PAD' }],
    });
  });

  it('reads the Facebook AI label from a config_FACEBOOK column', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,media,config_FACEBOOK',
        'Reel,2026-10-19T09:00:00Z,https://cdn/reel.mp4,"{""postType"":""REEL"",""aiGenerated"":true}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'fb_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      facebookConfigs: [{ pageId: 'fb_1', postType: 'REEL', aiGenerated: true }],
    });
  });

  it('reads a Facebook carousel from a config_FACEBOOK column', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,media,config_FACEBOOK',
        'Arrivals,2026-10-19T09:00:00Z,https://cdn/a.png;https://cdn/b.png,"{""carouselCards"":[{""link"":""https://acme.test/a""},{""link"":""https://acme.test/b"",""title"":""Bags""}]}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'fb_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      facebookConfigs: [
        {
          pageId: 'fb_1',
          imageLayout: 'CAROUSEL',
          carouselCards: [{ link: 'https://acme.test/a' }, { link: 'https://acme.test/b', title: 'Bags' }],
        },
      ],
    });
  });

  it('reads Instagram user tags from a config_INSTAGRAM column', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,media,config_INSTAGRAM',
        'Bakery,2026-10-19T09:00:00Z,https://cdn/a.png,"{""userTags"":[{""username"":""@ada"",""x"":0.4,""y"":0.6}]}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'ig_7c3e', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      instagramConfigs: [
        {
          connectionId: 'ig_7c3e',
          userTags: [{ username: 'ada', x: 0.4, y: 0.6 }],
        },
      ],
    });
  });

  it('refuses a bulk row whose per-platform column the API would reject, with its row number', async () => {
    const path = csvPath(['text,scheduledAt,thumbnail_TIKTOK', 'Clip,2026-10-19T09:00:00Z,https://cdn/t.png', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TIKTOK', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('Row 2'),
    });
  });

  it('reads media_<PLATFORM> and alt_<PLATFORM> columns, one alt text per line of the cell', async () => {
    const path = csvPath(
      [
        'text,scheduledAt,media,media_TWITTER,alt_TWITTER',
        'Arrivals,2026-10-19T09:00:00Z,https://cdn/a.png;https://cdn/b.png;https://cdn/c.png,https://cdn/x1.png;https://cdn/x2.png,"First, with a comma; and a semicolon',
        'Second"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'tw_4d1b', '-a', 'ig_7c3e', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      contentType: 'CAROUSEL',
      platformMedia: [
        {
          platform: 'TWITTER',
          mediaUrls: ['https://cdn/x1.png', 'https://cdn/x2.png'],
          mediaAltTexts: ['First, with a comma; and a semicolon', 'Second'],
        },
      ],
    });

    const single = csvPath(
      ['text,scheduledAt,media,media_TWITTER', 'Arrivals,2026-10-19T09:00:00Z,https://cdn/a.png;https://cdn/b.png,https://cdn/x.png', ''].join('\n')
    );
    await expect(run(['post', 'bulk', '--csv', single, '-a', 'tw_4d1b', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('Row 2'),
    });
  });

  it("reads a platform's own media from --dir files", async () => {
    const dir = mkdtempSync(join(workspace, 'media-'));
    writeFileSync(
      join(dir, '01.md'),
      [
        '---',
        'at: 2026-10-19T09:00:00Z',
        'media: [https://cdn/long.mp4]',
        'instagram:',
        '  media: [https://cdn/short.mp4]',
        '  alt: [Thirty seconds]',
        '---',
        'Clip',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--dir', dir, '-a', 'ig_7c3e', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      platformMedia: [
        {
          platform: 'INSTAGRAM',
          mediaUrls: ['https://cdn/short.mp4'],
          mediaAltTexts: ['Thirty seconds'],
        },
      ],
    });
  });

  it('reads first comments from --dir files and refuses keepLinks there', async () => {
    const dir = mkdtempSync(join(workspace, 'posts-'));
    writeFileSync(
      join(dir, '01.md'),
      ['---', 'at: 2026-10-19T09:00:00Z', 'linkedin:', '  firstComment: Slides in the comments', '  firstCommentDelay: 15', '---', 'Talk', ''].join(
        '\n'
      )
    );

    await run(['post', 'bulk', '--dir', dir, '-P', 'LINKEDIN', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      firstComments: [
        {
          platform: 'LINKEDIN',
          text: 'Slides in the comments',
          delayMinutes: 15,
        },
      ],
    });

    writeFileSync(join(dir, '02.md'), ['---', 'at: 2026-10-20T09:00:00Z', 'twitter:', '  keepLinks: true', '---', 'example.com', ''].join('\n'));
    await expect(run(['post', 'bulk', '--dir', dir, '-P', 'TWITTER', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('02.md'),
    });
  });
});

describe('thread replies', () => {
  const threadAccounts: SocialAccount[] = [
    ...accounts,
    {
      id: 'bs_1',
      platform: 'BLUESKY',
      displayName: 'Acme',
      username: 'acme.bsky.social',
      avatarUrl: '',
      status: 'active',
    },
  ];

  const csvPath = (contents: string): string => {
    const path = join(workspace, `thread-${Math.random().toString(16).slice(2)}.csv`);
    writeFileSync(path, contents);
    return path;
  };

  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: threadAccounts,
    });
    vi.mocked(client.createUploadUrls).mockReset();
    vi.mocked(client.validatePost).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds one reply per --thread-reply flag, keeping commas and = in the text, and images per reply', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Opening post',
      '-a',
      'tw_4d1b',
      '-a',
      'bs_1',
      '--thread-reply',
      'X=Second, with a comma = sign',
      '--thread-reply',
      'TWITTER=',
      '--thread-reply',
      'bluesky=Bluesky reply',
      '--thread-media',
      'x:2=https://cdn/a.png',
      '--thread-media',
      'TWITTER:2=https://cdn/b.gif',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['TWITTER', 'BLUESKY'],
      threadReplies: [
        {
          platform: 'TWITTER',
          texts: ['Second, with a comma = sign', ''],
          mediaUrls: [[], ['https://cdn/a.png', 'https://cdn/b.gif']],
        },
        { platform: 'BLUESKY', texts: ['Bluesky reply'] },
      ],
    });
  });

  it('refuses --thread-media without a matching reply, or in the wrong shape', async () => {
    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--thread-reply', 'X=One', '--thread-media', 'X:2=https://cdn/a.png', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--thread-reply', 'X=One', '--thread-media', 'X=https://cdn/a.png', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('refuses a thread next to a first comment on the same platform', async () => {
    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--thread-reply', 'X=One', '--first-comment', 'X=Two', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 5 });
  });

  it('uploads a local reply image before the dry run checks the post', async () => {
    const image = join(workspace, 'reply.png');
    writeFileSync(image, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    vi.mocked(client.createUploadUrls).mockResolvedValue({
      urls: [
        {
          fileName: 'reply.png',
          uploadUrl: 'https://upload.test/reply.png',
          publicUrl: 'https://cdn/reply.png',
          key: 'k',
          expiresAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 }))
    );
    vi.mocked(client.validatePost).mockResolvedValue({
      valid: true,
      outcome: 'PUBLISH_NOW',
      requiredPermissions: [],
      issues: [],
      accounts: [],
      notChecked: [],
    });

    await run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--thread-reply', 'X=', '--thread-media', `X:1=${image}`, '--dry-run']);

    expect(client.createUploadUrls).toHaveBeenCalledWith({
      files: [{ fileName: 'reply.png', mimeType: 'image/png' }],
    });
    expect(client.validatePost).toHaveBeenCalledWith(
      expect.objectContaining({
        threadReplies: [
          {
            platform: 'TWITTER',
            texts: [''],
            mediaUrls: [['https://cdn/reply.png']],
          },
        ],
      })
    );
  });

  it('sends the threads on update, and --clear-threads as an empty array', async () => {
    await run(['post', 'update', 'post_1', '--thread-reply', 'BLUESKY=New reply', '--print-body']);
    expect(stdoutJson().data).toEqual({
      threadReplies: [{ platform: 'BLUESKY', texts: ['New reply'] }],
    });

    written = [];
    await run(['post', 'update', 'post_1', '--clear-threads', '--print-body']);
    expect(stdoutJson().data).toEqual({ threadReplies: [] });

    await expect(run(['post', 'update', 'post_1', '--clear-threads', '--thread-reply', 'X=Hi', '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  it("reads numbered thread columns from a bulk CSV, a reply's images split on ;", async () => {
    const path = csvPath(
      [
        'text,scheduledAt,thread1_TWITTER,thread2_TWITTER,threadMedia2_TWITTER,thread1_BLUESKY',
        'Launch,2026-10-19T09:00:00Z,"Second, with a comma",,https://cdn/a.png;https://cdn/b.png,On Bluesky',
        'Plain,2026-10-20T09:00:00Z,Only one,,,',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'tw_4d1b', '-a', 'bs_1', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      threadReplies: [
        {
          platform: 'TWITTER',
          texts: ['Second, with a comma', ''],
          mediaUrls: [[], ['https://cdn/a.png', 'https://cdn/b.png']],
        },
        { platform: 'BLUESKY', texts: ['On Bluesky'] },
      ],
    });
    expect(batch?.posts[1]).toMatchObject({
      threadReplies: [{ platform: 'TWITTER', texts: ['Only one'] }],
    });
  });

  it("refuses a gap in a row's thread and an unnumbered thread column", async () => {
    const gap = csvPath(['text,scheduledAt,thread1_TWITTER,thread2_TWITTER', 'Hi,2026-10-19T09:00:00Z,,Two', ''].join('\n'));
    await expect(run(['post', 'bulk', '--csv', gap, '-a', 'tw_4d1b', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('Row 2'),
    });

    const unnumbered = csvPath(['text,scheduledAt,thread_TWITTER', 'Hi,2026-10-19T09:00:00Z,Two', ''].join('\n'));
    await expect(run(['post', 'bulk', '--csv', unnumbered, '-a', 'tw_4d1b', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('reads threads from --dir files', async () => {
    const dir = mkdtempSync(join(workspace, 'threads-'));
    writeFileSync(
      join(dir, '01.md'),
      ['---', 'at: 2026-10-19T09:00:00Z', 'bluesky:', '  thread:', '    - Part two', '    - Part three', '---', 'Part one', ''].join('\n')
    );

    await run(['post', 'bulk', '--dir', dir, '-a', 'bs_1', '--print-body']);

    const [batch] = stdoutJson().data as { posts: Record<string, unknown>[] }[];
    expect(batch?.posts[0]).toMatchObject({
      threadReplies: [{ platform: 'BLUESKY', texts: ['Part two', 'Part three'] }],
    });
  });

  it("shows each platform's thread status, reply count, images and error in post get", async () => {
    setOutputMode('human');
    const target = {
      platform: 'TWITTER' as const,
      status: 'PUBLISHED' as const,
      connectionId: 'tw_4d1b',
      mediaUrls: [],
      mediaAltTexts: [],
      previewUrls: [],
      createdAt: '2026-10-19T09:00:00Z',
      updatedAt: '2026-10-19T09:00:00Z',
      editableFields: [],
    };
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'COMPLETED',
      contentType: 'TEXT',
      text: 'Opening post',
      timezone: 'UTC',
      platforms: [
        {
          ...target,
          id: 'pp_1',
          threadReplies: ['Two', 'Three'],
          threadReplyMediaUrls: [[], ['https://cdn/a.png', 'https://cdn/b.png']],
          threadStatus: 'PUBLISHED',
          threadReplyIds: ['1', '2'],
        },
        {
          ...target,
          id: 'pp_2',
          platform: 'BLUESKY',
          connectionId: 'bs_1',
          threadReplies: ['Two', 'Three', 'Four'],
          threadReplyMediaUrls: [],
          threadStatus: 'FAILED',
          threadReplyIds: ['at://1'],
          threadError: 'Rate limited',
        },
      ],
      labels: [],
    } as never);

    await run(['post', 'get', 'post_1']);

    const out = written.join('');
    expect(out).toContain('THREAD');
    expect(out).toContain('PUBLISHED · 2/2 replies sent · 2 images');
    expect(out).toContain('FAILED · 1/3 replies sent: Rate limited');
  });
});

describe('Pinterest boards by name', () => {
  const pinterest: SocialAccount = {
    id: 'pin_3c1d',
    platform: 'PINTEREST',
    displayName: 'Acme',
    username: 'acme',
    avatarUrl: '',
    status: 'active',
  };
  const create = ['post', 'create', '-t', 'Pin', '-a', 'pin_3c1d', '-m', 'https://cdn/a.png'];

  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: [...accounts, pinterest],
    });
    vi.mocked(client.listPinterestBoards).mockResolvedValue({
      boards: [
        { id: '549755885175', name: 'Small Living Room Ideas' },
        { id: '549755885176', name: 'Patio' },
        { id: '549755885177', name: 'patio' },
        { id: '549755885178', name: 'Kitchen' },
        { id: '549755885179', name: 'KITCHEN' },
      ],
    });
  });

  it('sends the name and shows the board it resolves to with --print-body', async () => {
    await run([...create, '--pinterest-board-name', 'small living room ideas', '--print-body']);

    expect(client.listPinterestBoards).toHaveBeenCalledWith('pin_3c1d');
    expect(stdoutJson()).toMatchObject({
      data: {
        pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'small living room ideas' }],
      },
      meta: {
        dryRun: true,
        pinterestBoards: [
          {
            connectionId: 'pin_3c1d',
            boardName: 'small living room ideas',
            boardId: '549755885175',
            resolvedName: 'Small Living Room Ideas',
          },
        ],
      },
    });
    expect(client.createPost).not.toHaveBeenCalled();
  });

  it('leaves the name to the API on a real run', async () => {
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_9',
      queuedPlatforms: ['PINTEREST'],
    } as never);

    await run([...create, '--pinterest-board-name', 'Small Living Room Ideas']);

    expect(client.listPinterestBoards).not.toHaveBeenCalled();
    expect(client.createPost).toHaveBeenCalledWith(
      expect.objectContaining({
        pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'Small Living Room Ideas' }],
      })
    );
  });

  it('refuses a missing or shared name with --print-body without falling back to another board', async () => {
    await expect(run([...create, '--pinterest-board-name', 'Bathroom', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: 'No board named "Bathroom" on this Pinterest account.',
    });
    await expect(run([...create, '--pinterest-board-name', ' kitchen ', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: expect.stringContaining('549755885178, 549755885179'),
    });
    await run([...create, '--pinterest-board-name', 'Patio', '--print-body']);
    expect(stdoutJson()).toMatchObject({
      meta: { pinterestBoards: [{ boardId: '549755885176' }] },
    });
  });

  it('refuses a board id and a board name together, from flags or from a config', async () => {
    await expect(run([...create, '--pinterest-board', '549755885175', '--pinterest-board-name', 'Patio', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: 'Pass --pinterest-board or --pinterest-board-name, not both.',
    });

    await expect(run([...create, '--config', 'PINTEREST={"boardId":"549755885175","boardName":"Patio"}', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: 'Pass boardId or boardName for a Pinterest account, not both.',
    });
    expect(client.listPinterestBoards).not.toHaveBeenCalled();
  });

  it('lets a flag replace the board a file names', async () => {
    const file = join(workspace, 'pin.md');
    writeFileSync(
      file,
      ['---', 'accounts: [pin_3c1d]', 'media: [https://cdn/a.png]', 'pinterest:', '  boardId: "549755885176"', '---', 'Pin', ''].join('\n')
    );

    await run(['post', 'create', '--file', file, '--pinterest-board-name', 'Small Living Room Ideas', '--print-body']);

    expect(stdoutJson()).toMatchObject({
      data: {
        pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'Small Living Room Ideas' }],
      },
    });
    expect((stdoutJson().data as { pinterestConfigs: object[] }).pinterestConfigs[0]).not.toHaveProperty('boardId');
  });

  it('resolves the name on post update with the account', async () => {
    await run(['post', 'update', 'post_1', '-a', 'pin_3c1d', '--pinterest-board-name', 'Patio', '--print-body']);

    expect(stdoutJson()).toMatchObject({
      data: {
        pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'Patio' }],
      },
      meta: {
        pinterestBoards: [{ boardId: '549755885176', resolvedName: 'Patio' }],
      },
    });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('resolves boardName from a bulk CSV config column once per account', async () => {
    const path = join(workspace, 'pins.csv');
    writeFileSync(
      path,
      [
        'text,scheduledAt,media,config_PINTEREST',
        'One,2026-10-19T09:00:00Z,https://cdn/a.png,"{""boardName"":""Patio""}"',
        'Two,2026-10-20T09:00:00Z,https://cdn/b.png,"{""boardName"":""Patio""}"',
        '',
      ].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'pin_3c1d', '--print-body']);

    expect(client.listPinterestBoards).toHaveBeenCalledTimes(1);
    expect(stdoutJson()).toMatchObject({
      data: [
        {
          pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'Patio' }],
        },
      ],
      meta: {
        pinterestBoards: [
          {
            connectionId: 'pin_3c1d',
            boardName: 'Patio',
            boardId: '549755885176',
          },
        ],
      },
    });
  });

  it('checks the names in a bulk JSON file with --print-body', async () => {
    const path = join(workspace, 'pins.json');
    writeFileSync(
      path,
      JSON.stringify({
        platforms: ['PINTEREST'],
        pinterestConnectionIds: ['pin_3c1d'],
        posts: [
          {
            contentType: 'IMAGE',
            scheduledAt: '2026-10-19T09:00:00Z',
            mediaUrls: ['https://cdn/a.png'],
            pinterestConfigs: [{ connectionId: 'pin_3c1d', boardName: 'Bathroom' }],
          },
        ],
      })
    );

    await expect(run(['post', 'bulk', '--json-file', path, '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
      message: 'No board named "Bathroom" on this Pinterest account.',
    });
  });
});

describe('post create --dry-run', () => {
  const report = (overrides: Partial<PostValidationReport> = {}): PostValidationReport => ({
    valid: true,
    outcome: 'PUBLISH_NOW',
    requiredPermissions: ['posts.publish'],
    issues: [],
    accounts: [
      {
        platform: 'TWITTER',
        connectionId: 'tw_4d1b',
        accountName: '@acme',
        status: 'READY',
        issues: [],
      },
    ],
    notChecked: [
      {
        code: 'DUPLICATE_CONTENT',
        message: 'Duplicates are only checked at publish time',
      },
    ],
    ...overrides,
  });

  beforeEach(() => {
    vi.mocked(client.validatePost).mockReset();
    vi.mocked(client.createPost).mockReset();
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts,
    } as never);
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('asks the server to check the post and never creates it', async () => {
    vi.mocked(client.validatePost).mockResolvedValue(report());

    await run(['post', 'create', '-t', 'Hello', '-a', 'tw_4d1b', '--dry-run']);

    expect(client.validatePost).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Hello',
        platforms: ['TWITTER'],
        twitterConnectionIds: ['tw_4d1b'],
      })
    );
    expect(client.createPost).not.toHaveBeenCalled();
    expect(stdoutJson()).toMatchObject({
      ok: true,
      command: 'post.create',
      data: report(),
      meta: { dryRun: true },
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('exits 5 with the report when the post would be refused', async () => {
    vi.mocked(client.validatePost).mockResolvedValue(
      report({
        valid: false,
        accounts: [
          {
            platform: 'TWITTER',
            connectionId: 'tw_4d1b',
            status: 'BLOCKED',
            issues: [
              {
                code: 'TEXT_TOO_LONG',
                severity: 'ERROR',
                message: 'Too long for X',
                platform: 'TWITTER',
              },
            ],
          },
        ],
      })
    );

    await run(['post', 'create', '-t', 'x'.repeat(400), '-a', 'tw_4d1b', '--dry-run']);

    expect((stdoutJson().data as PostValidationReport).accounts[0].issues[0].code).toBe('TEXT_TOO_LONG');
    expect(process.exitCode).toBe(5);
  });

  it('prints each account with its problems in a terminal', async () => {
    setOutputMode('human');
    vi.mocked(client.validatePost).mockResolvedValue(
      report({
        valid: false,
        issues: [
          {
            code: 'MEDIA_NOT_UPLOADED',
            severity: 'ERROR',
            message: 'Media was never uploaded',
          },
        ],
        accounts: [
          {
            platform: 'TWITTER',
            connectionId: 'tw_4d1b',
            accountName: '@acme',
            status: 'WARNING',
            issues: [
              {
                code: 'X_CREDITS_INSUFFICIENT',
                severity: 'WARNING',
                message: 'Credits are low',
              },
            ],
          },
        ],
      })
    );

    await run(['post', 'create', '-t', 'Hello', '-a', 'tw_4d1b', '--dry-run']);

    const out = written.join('');
    expect(out).toContain('Would be refused: 1 problem');
    expect(out).toContain('TWITTER  @acme');
    expect(out).toContain('Credits are low');
    expect(out).toContain('[MEDIA_NOT_UPLOADED]');
    expect(process.exitCode).toBe(5);
  });

  it('still prints the body offline with --print-body', async () => {
    await run(['post', 'create', '-t', 'Hello', '-a', 'tw_4d1b', '--print-body']);

    expect(client.validatePost).not.toHaveBeenCalled();
    expect(stdoutJson().data).toMatchObject({ text: 'Hello' });
  });
});

describe('post bulk --dry-run', () => {
  beforeEach(() => {
    vi.mocked(client.validateBulkPosts).mockReset();
    vi.mocked(client.bulkSchedulePosts).mockReset();
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('checks every row with the server, names the refused ones by line and exits 5', async () => {
    const file = join(workspace, 'bulk-dry-run.json');
    writeFileSync(
      file,
      JSON.stringify({
        platforms: ['TWITTER'],
        twitterConnectionIds: ['tw_4d1b'],
        posts: [
          {
            contentType: 'TEXT',
            text: 'one',
            scheduledAt: '2030-01-01T09:00:00Z',
          },
          {
            contentType: 'TEXT',
            text: '',
            scheduledAt: '2030-01-02T09:00:00Z',
          },
        ],
      })
    );
    const valid = {
      valid: true,
      outcome: 'SCHEDULED',
      requiredPermissions: [],
      issues: [],
      accounts: [],
      notChecked: [],
    } as PostValidationReport;
    vi.mocked(client.validateBulkPosts).mockResolvedValue({
      valid: false,
      totalValid: 1,
      totalInvalid: 1,
      results: [
        { index: 0, report: valid },
        {
          index: 1,
          report: {
            ...valid,
            valid: false,
            issues: [
              {
                code: 'TEXT_REQUIRED',
                severity: 'ERROR',
                message: 'Text is required',
              },
            ],
          },
        },
      ],
    });

    await run(['post', 'bulk', '--json-file', file, '--timezone', 'UTC', '--dry-run']);

    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
    const result = stdoutJson();
    expect(result.meta).toMatchObject({
      dryRun: true,
      total: 2,
      valid: 1,
      invalid: 1,
    });
    expect((result.data as { line: number }[]).map((row) => row.line)).toEqual([1, 2]);
    expect(process.exitCode).toBe(5);
  });
});

describe('labels on posts', () => {
  const labelled = {
    id: 'post_1',
    status: 'SCHEDULED' as const,
    contentType: 'TEXT' as const,
    text: 'Launch',
    timezone: 'UTC',
    mediaUrls: [],
    platforms: [],
    createdAt: '',
    updatedAt: '',
    userId: 'u',
    mediaRetained: true,
    labels: [
      { id: 'lbl_brand_a', name: 'Brand A', color: '#3B82F6' },
      { id: 'lbl_launch', name: 'Launch', color: '#EF4444' },
    ],
  };

  const writeTemp = (name: string, contents: string): string => {
    const path = join(mkdtempSync(join(workspace, 'labels-')), name);
    writeFileSync(path, contents);
    return path;
  };

  it('sends one labelIds entry per --label on create, and refuses a comma-separated value', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });

    await run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--label', 'lbl_brand_a', '--label', 'lbl_launch', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      labelIds: ['lbl_brand_a', 'lbl_launch'],
    });

    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', '--label', 'lbl_brand_a,lbl_launch', '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('one label id'),
    });
  });

  it('lets --label override the labels of the file', async () => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({ accounts });
    const file = writeTemp('post.md', ['---', 'accounts: [tw_4d1b]', 'labels: [lbl_old]', '---', 'Hi', ''].join('\n'));

    await run(['post', 'create', '--file', file, '--label', 'lbl_launch', '--print-body']);

    expect(stdoutJson().data).toMatchObject({ labelIds: ['lbl_launch'] });
  });

  it('sends labels on update on their own, and --clear-labels as an empty list', async () => {
    await run(['post', 'update', 'post_1', '--label', 'lbl_brand_a', '--print-body']);
    expect(stdoutJson().data).toEqual({ labelIds: ['lbl_brand_a'] });

    written = [];
    await run(['post', 'update', 'post_1', '--clear-labels', '--print-body']);
    expect(stdoutJson().data).toEqual({ labelIds: [] });

    await expect(run(['post', 'update', 'post_1', '--clear-labels', '--label', 'lbl_brand_a', '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  it('names the label flags when an update changes nothing', async () => {
    await expect(run(['post', 'update', 'post_1'])).rejects.toMatchObject({
      exitCode: 2,
      hint: expect.stringContaining('--label, --clear-labels'),
    });
  });

  it('replaces the labels of a post of any status with post labels, and --clear-labels sends an empty list', async () => {
    vi.mocked(client.setPostLabels).mockResolvedValue({
      ...labelled,
      status: 'COMPLETED',
    });

    await run(['post', 'labels', 'post_1', '--label', 'lbl_brand_a', '--label', 'lbl_launch']);
    expect(client.setPostLabels).toHaveBeenCalledWith('post_1', ['lbl_brand_a', 'lbl_launch']);
    expect(stdoutJson().data).toMatchObject({
      id: 'post_1',
      status: 'COMPLETED',
    });

    await run(['post', 'labels', 'post_1', '--clear-labels']);
    expect(client.setPostLabels).toHaveBeenLastCalledWith('post_1', []);

    setOutputMode('human');
    written = [];
    await run(['post', 'labels', 'post_1', '--label', 'lbl_brand_a']);
    expect(written.join('')).toMatch(/labels\s+Brand A, Launch/);
  });

  it('refuses post labels with neither or both of --label and --clear-labels', async () => {
    await expect(run(['post', 'labels', 'post_1'])).rejects.toMatchObject({
      exitCode: 2,
    });
    await expect(run(['post', 'labels', 'post_1', '--label', 'lbl_brand_a', '--clear-labels'])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.setPostLabels).not.toHaveBeenCalled();
  });

  it('filters post list by label and shows a LABELS column only when a post has labels', async () => {
    vi.mocked(client.listPosts).mockResolvedValue({
      posts: [labelled],
      total: 1,
      hasMore: false,
    });

    await run(['post', 'list', '--label', 'lbl_brand_a', '--label', 'lbl_launch']);

    expect(client.listPosts).toHaveBeenCalledWith(expect.objectContaining({ labelIds: ['lbl_brand_a', 'lbl_launch'] }));

    setOutputMode('human');
    written = [];
    await run(['post', 'list']);
    expect(written.join('')).toMatch(/LABELS[\s\S]*Brand A, Launch/);

    vi.mocked(client.listPosts).mockResolvedValue({
      posts: [{ ...labelled, labels: [] }],
      total: 1,
      hasMore: false,
    });
    written = [];
    await run(['post', 'list']);
    expect(written.join('')).not.toContain('LABELS');
  });

  it('shows the label names in post get', async () => {
    vi.mocked(client.getPost).mockResolvedValue(labelled);
    setOutputMode('human');

    await run(['post', 'get', 'post_1']);

    expect(written.join('')).toMatch(/labels\s+Brand A, Launch/);
  });

  it('refuses labels in every bulk source before sending anything', async () => {
    const dirFile = writeTemp('01.md', ['---', 'at: 2026-10-20T09:00:00Z', 'labels: [lbl_launch]', '---', 'Hi', ''].join('\n'));
    const csv = writeTemp('bulk.csv', ['text,scheduledAt,labels', 'Hi,2026-10-20T09:00:00Z,lbl_launch', ''].join('\n'));
    const json = writeTemp(
      'bulk.json',
      JSON.stringify({
        platforms: ['TWITTER'],
        twitterConnectionIds: ['tw_4d1b'],
        posts: [
          {
            contentType: 'TEXT',
            text: 'Hi',
            scheduledAt: '2026-10-20T09:00:00Z',
            labelIds: ['lbl_launch'],
          },
        ],
      })
    );

    for (const source of [
      ['--dir', join(dirFile, '..')],
      ['--csv', csv],
      ['--json-file', json],
    ]) {
      await expect(run(['post', 'bulk', ...source, '-P', 'TWITTER', '--print-body'])).rejects.toMatchObject({
        exitCode: 5,
        message: expect.stringContaining('labels are not available for bulk scheduling'),
      });
    }
    expect(client.bulkSchedulePosts).not.toHaveBeenCalled();
  });
});

describe('Reddit, posting queues, manual channels and first comment images', () => {
  const platformRow = (overrides: Partial<SocialPostPlatform>): SocialPostPlatform => ({
    ...PLATFORM_ROW_DEFAULTS,
    id: 'pp_1',
    platform: 'TWITTER',
    status: 'PENDING',
    mediaUrls: [],
    mediaAltTexts: [],
    previewUrls: [],
    createdAt: '',
    updatedAt: '',
    ...overrides,
  });

  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: [
        ...accounts,
        {
          id: 'rd_1',
          platform: 'REDDIT',
          displayName: 'u/acme',
          username: 'acme',
          avatarUrl: '',
          status: 'active',
        },
        {
          id: 'man_1',
          platform: 'MANUAL',
          displayName: 'Substack',
          username: '',
          avatarUrl: '',
          status: 'active',
          postingUrl: 'https://acme.substack.com/publish',
        },
      ],
    });
  });

  it('sends a Reddit account with its subreddit, title, flair, link and NSFW mark', async () => {
    await run([
      'post',
      'create',
      '-t',
      'We open-sourced the scheduler',
      '-a',
      'rd_1',
      '--reddit-subreddit',
      'r/SaaS',
      '--reddit-title',
      ' We open-sourced our scheduler ',
      '--reddit-flair',
      'f_launch',
      '--reddit-link',
      'https://acme.example/oss',
      '--reddit-nsfw',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['REDDIT'],
      redditConnectionIds: ['rd_1'],
      redditConfigs: [
        {
          connectionId: 'rd_1',
          subreddit: 'SaaS',
          title: 'We open-sourced our scheduler',
          flairId: 'f_launch',
          link: 'https://acme.example/oss',
          nsfw: true,
        },
      ],
    });
  });

  it('posts to the own Reddit profile with a title and no subreddit, from the flag or a reddit block', async () => {
    const path = join(workspace, 'reddit-profile.md');
    writeFileSync(path, ['---', 'accounts: [rd_1]', 'reddit:', '  target: profile', '  title: Launch day', '---', 'Hi', ''].join('\n'));

    for (const args of [
      ['-t', 'Hi', '-a', 'rd_1', '--reddit-target', 'profile', '--reddit-title', 'Launch day'],
      ['-f', path],
    ]) {
      written = [];
      await run(['post', 'create', ...args, '--print-body']);

      expect(stdoutJson().data).toMatchObject({
        redditConfigs: [{ connectionId: 'rd_1', target: 'PROFILE', title: 'Launch day' }],
      });
    }
  });

  it('keeps a stored profile target when --alt resends the post, and moves it when a subreddit is named', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/a.png'],
      platforms: [platformRow({ platform: 'REDDIT', connectionId: 'rd_1', redditTarget: 'PROFILE', redditTitle: 'Launch day' })],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'A print', '--print-body']);
    expect(stdoutJson().data).toMatchObject({ redditConfigs: [{ connectionId: 'rd_1', target: 'PROFILE', title: 'Launch day' }] });

    written = [];
    await run(['post', 'update', 'post_1', '--alt', 'A print', '--reddit-subreddit', 'SaaS', '--print-body']);
    expect(stdoutJson().data).toMatchObject({
      redditConfigs: [{ connectionId: 'rd_1', target: 'SUBREDDIT', subreddit: 'SaaS', title: 'Launch day' }],
    });
  });

  it('refuses a Reddit target that does not exist and a profile post without a title', async () => {
    await expect(
      run(['post', 'create', '-t', 'Hi', '-a', 'rd_1', '--reddit-target', 'u_acme', '--reddit-title', 'Hello', '--print-body'])
    ).rejects.toMatchObject({ exitCode: 2 });
    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'rd_1', '--reddit-target', 'PROFILE', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('refuses a Reddit post without a subreddit or a title, or with a name that is no subreddit', async () => {
    for (const flags of [
      ['--reddit-title', 'Hello'],
      ['--reddit-subreddit', 'SaaS'],
      ['--reddit-subreddit', 'r/no spaces', '--reddit-title', 'Hello'],
      ['--reddit-subreddit', 'SaaS', '--reddit-title', 'x'.repeat(301)],
    ]) {
      await expect(run(['post', 'create', '-t', 'Hi', '-a', 'rd_1', ...flags, '--print-body'])).rejects.toMatchObject({ exitCode: 5 });
    }

    written = [];
    await run(['post', 'create', '-t', 'Hi', '-a', 'rd_1', '--draft', '--print-body']);
    expect(stdoutJson().data).toMatchObject({ platforms: ['REDDIT'], saveAsDraft: true });
  });

  it('reads the Reddit options from a reddit block in a file', async () => {
    const path = join(workspace, 'reddit.md');
    writeFileSync(
      path,
      ['---', 'accounts: [rd_1]', 'reddit:', '  subreddit: SaaS', '  title: Launch day', '  nsfw: false', '---', 'Hi', ''].join('\n')
    );

    await run(['post', 'create', '-f', path, '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      redditConfigs: [{ connectionId: 'rd_1', subreddit: 'SaaS', title: 'Launch day', nsfw: false }],
    });
  });

  it('queues a post instead of scheduling it, and refuses --queue with --at, --draft or a lone position', async () => {
    await run(['post', 'create', '-t', 'Tip of the week', '-a', 'tw_4d1b', '--queue', 'q_1', '--queue-position', 'first', '--print-body']);

    const body = stdoutJson().data as Record<string, unknown>;
    expect(body).toMatchObject({ queueId: 'q_1', queuePosition: 'FIRST' });
    expect(body).not.toHaveProperty('scheduledAt');

    for (const flags of [
      ['--queue', 'q_1', '--at', '2026-12-10T09:00:00Z'],
      ['--queue', 'q_1', '--draft'],
      ['--queue-position', 'FIRST'],
    ]) {
      await expect(run(['post', 'create', '-t', 'Hi', '-a', 'tw_4d1b', ...flags, '--print-body'])).rejects.toMatchObject({ exitCode: 2 });
    }
  });

  it('refuses queue keys on update, where the API has no queue', async () => {
    const path = join(workspace, 'queued-update.md');
    writeFileSync(path, ['---', 'queue: q_1', '---', 'Hi', ''].join('\n'));

    await expect(run(['post', 'update', 'post_1', '-f', path, '--print-body'])).rejects.toMatchObject({
      exitCode: 2,
    });
    expect(client.updatePost).not.toHaveBeenCalled();
  });

  it('publishes a draft into a queue, and refuses --queue with --at or --now', async () => {
    vi.mocked(client.publishDraft).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      isScheduled: true,
      scheduledAt: '2026-12-08T09:00:00.000Z',
      awaitingApproval: false,
    });

    await run(['post', 'publish', 'post_1', '--queue', 'q_1']);

    expect(vi.mocked(client.publishDraft).mock.calls.at(-1)).toStrictEqual(['post_1', { timezone: 'UTC', queueId: 'q_1' }]);

    vi.mocked(client.publishDraft).mockClear();
    await expect(run(['post', 'publish', 'post_1', '--queue', 'q_1', '--now'])).rejects.toMatchObject({ exitCode: 2 });
    await expect(run(['post', 'publish', 'post_1', '--queue-position', 'FIRST'])).rejects.toMatchObject({ exitCode: 2 });
    expect(client.publishDraft).not.toHaveBeenCalled();
  });

  it('lets bulk rows leave scheduledAt out only when the batch has a queue', async () => {
    const path = join(workspace, 'queued.csv');
    writeFileSync(path, ['text,scheduledAt', 'First,', 'Second,2026-12-10T09:00:00Z', ''].join('\n'));

    await expect(run(['post', 'bulk', '--csv', path, '-P', 'TWITTER', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });

    written = [];
    await run(['post', 'bulk', '--csv', path, '-P', 'TWITTER', '--queue', 'q_1', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      queueId: 'q_1',
      posts: [
        { text: 'First', contentType: 'TEXT' },
        { text: 'Second', scheduledAt: '2026-12-10T09:00:00.000Z' },
      ],
    });
    expect((batch?.posts as Record<string, unknown>[] | undefined)?.[0]).not.toHaveProperty('scheduledAt');
  });

  it('targets a manual channel and posts a connected account by hand', async () => {
    await run(['post', 'create', '-t', 'Our December issue is out', '-a', 'li_22aa', '-a', 'man_1', '--publish-manually', 'li_22aa', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['LINKEDIN', 'MANUAL'],
      linkedinConnectionIds: ['li_22aa'],
      manualChannelIds: ['man_1'],
      publishManuallyAccountIds: ['li_22aa'],
    });

    await expect(run(['post', 'create', '-t', 'Hi', '-a', 'li_22aa', '--publish-manually', 'tw_4d1b', '--print-body'])).rejects.toMatchObject({
      exitCode: 5,
    });
  });

  it('needs --platform for --publish-manually on update, and keeps the stored flags when --alt resends the targets', async () => {
    await expect(run(['post', 'update', 'post_1', '--publish-manually', 'li_22aa', '--print-body'])).rejects.toMatchObject({ exitCode: 2 });

    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'IMAGE',
      text: 'Launch',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/hero.png'],
      platforms: [
        platformRow({ id: 'pp_1', platform: 'LINKEDIN', connectionId: 'li_22aa', publishManually: true }),
        platformRow({ id: 'pp_2', platform: 'MANUAL', connectionId: 'man_1', publishManually: true }),
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    written = [];
    await run(['post', 'update', 'post_1', '--alt', 'The issue cover', '--print-body']);

    expect(stdoutJson().data).toEqual({
      mediaAltTexts: ['The issue cover'],
      platforms: ['LINKEDIN', 'MANUAL'],
      linkedinConnectionIds: ['li_22aa'],
      manualChannelIds: ['man_1'],
      publishManuallyAccountIds: ['li_22aa'],
    });
  });

  it('marks an entry posted with the link of the live post', async () => {
    vi.mocked(client.markPostPosted).mockResolvedValue({ id: 'post_1', status: 'COMPLETED' } as never);

    await run(['post', 'mark-posted', 'post_1', 'pp_2', '--url', ' https://acme.substack.com/p/december ']);

    expect(client.markPostPosted).toHaveBeenCalledWith('post_1', 'pp_2', {
      postUrl: 'https://acme.substack.com/p/december',
    });

    await run(['post', 'mark-posted', 'post_1', 'pp_2']);
    expect(client.markPostPosted).toHaveBeenLastCalledWith('post_1', 'pp_2', {});

    vi.mocked(client.markPostPosted).mockClear();
    await expect(run(['post', 'mark-posted', 'post_1', 'pp_2', '--url', 'substack'])).rejects.toMatchObject({
      exitCode: 2,
    });
    expect(client.markPostPosted).not.toHaveBeenCalled();
  });

  it('stops watching once the only entries left wait to be posted by hand', async () => {
    vi.mocked(client.getPost).mockResolvedValue({ id: 'post_1', status: 'AWAITING_MANUAL', platforms: [] } as never);
    vi.mocked(client.listPostResults).mockResolvedValue({
      postId: 'post_1',
      status: 'AWAITING_MANUAL',
      results: [
        { platformId: 'pp_1', platform: 'TWITTER', status: 'PUBLISHED', publishManually: false, editableFields: [] },
        { platformId: 'pp_2', platform: 'MANUAL', status: 'AWAITING_MANUAL', publishManually: true, editableFields: [] },
      ],
    });

    await run(['post', 'watch', 'post_1']);

    expect(stdoutJson()).toMatchObject({ meta: { published: 1, failed: 0, awaiting: 1 } });
  });

  it('sends first comment images and refuses them where the platform takes none', async () => {
    await run([
      'post',
      'create',
      '-t',
      'Launch day',
      '-a',
      'tw_4d1b',
      '--first-comment',
      'TWITTER=Screenshots below',
      '--first-comment-media',
      'TWITTER=https://cdn.acme.example/one.png',
      '--first-comment-media',
      'X=https://cdn.acme.example/two.png',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      firstComments: [
        {
          platform: 'TWITTER',
          text: 'Screenshots below',
          mediaUrls: ['https://cdn.acme.example/one.png', 'https://cdn.acme.example/two.png'],
        },
      ],
    });

    for (const flags of [
      ['-a', 'ig_7c3e', '--first-comment', 'INSTAGRAM=Hi', '--first-comment-media', 'INSTAGRAM=https://cdn/a.png'],
      [
        '-a',
        'li_22aa',
        '--first-comment',
        'LINKEDIN=Hi',
        '--first-comment-media',
        'LINKEDIN=https://cdn/a.png',
        '--first-comment-media',
        'LINKEDIN=https://cdn/b.png',
      ],
      ['-a', 'tw_4d1b', '--first-comment-media', 'TWITTER=https://cdn/a.png'],
      ['-a', 'tw_4d1b', '--first-comment', 'TWITTER=Hi', '--first-comment-media', 'TWITTER=https://cdn/a.mp4'],
    ]) {
      await expect(run(['post', 'create', '-t', 'Hi', '-m', 'https://cdn/hero.png', ...flags, '--print-body'])).rejects.toMatchObject({
        exitCode: 5,
      });
    }
  });

  it('uploads a local first comment image before the post is created', async () => {
    const image = join(workspace, 'shot.png');
    writeFileSync(image, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    vi.mocked(client.createUploadUrls).mockResolvedValue({
      urls: [
        {
          fileName: 'shot.png',
          uploadUrl: 'https://uploads.example/put',
          publicUrl: 'https://cdn.adaptlypost.com/shot.png',
          key: 'k',
          expiresAt: '2026-12-06T15:00:00Z',
        },
      ],
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    vi.mocked(client.createPost).mockResolvedValue({
      postId: 'post_1',
      queuedPlatforms: [],
      skippedPlatforms: [],
      isScheduled: false,
    });

    await run([
      'post',
      'create',
      '-t',
      'Launch day',
      '-a',
      'tw_4d1b',
      '--first-comment',
      'TWITTER=Screenshot',
      '--first-comment-media',
      `TWITTER=${image}`,
    ]);

    expect(vi.mocked(client.createPost).mock.calls.at(-1)?.[0]).toMatchObject({
      firstComments: [{ platform: 'TWITTER', text: 'Screenshot', mediaUrls: ['https://cdn.adaptlypost.com/shot.png'] }],
    });
  });
});

describe('Snapchat', () => {
  const snapchatAccount = (id: string, displayName: string): SocialAccount => ({
    id,
    platform: 'SNAPCHAT',
    displayName,
    username: '',
    avatarUrl: '',
    status: 'active',
  });

  const snapchatRow = (id: string, connectionId: string, overrides: Partial<SocialPostPlatform>): SocialPostPlatform => ({
    ...PLATFORM_ROW_DEFAULTS,
    id,
    platform: 'SNAPCHAT',
    status: 'PENDING',
    connectionId,
    mediaUrls: [],
    mediaAltTexts: [],
    previewUrls: [],
    createdAt: '',
    updatedAt: '',
    ...overrides,
  });

  const csvPath = (contents: string): string => {
    const path = join(workspace, `bulk-${Math.random().toString(16).slice(2)}.csv`);
    writeFileSync(path, contents);
    return path;
  };

  beforeEach(() => {
    vi.mocked(client.listSocialAccounts).mockResolvedValue({
      accounts: [...accounts, snapchatAccount('sc_1', 'Acme'), snapchatAccount('sc_2', 'Acme Labs')],
    });
  });

  it('sends every Snapchat account of the post with the post type and story duration of the flags', async () => {
    await run([
      'post',
      'create',
      '-t',
      'New flavor drops Friday',
      '-m',
      'https://cdn/teaser.mp4',
      '-a',
      'sc_1',
      '-a',
      'sc_2',
      '--snapchat-type',
      'story',
      '--snapchat-duration',
      'one-week',
      '--print-body',
    ]);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['SNAPCHAT'],
      snapchatConnectionIds: ['sc_1', 'sc_2'],
      snapchatConfigs: [
        { connectionId: 'sc_1', postType: 'STORY', storyDuration: 'ONE_WEEK' },
        { connectionId: 'sc_2', postType: 'STORY', storyDuration: 'ONE_WEEK' },
      ],
    });
  });

  it('refuses a Snapchat post type or story duration the API does not take', async () => {
    for (const flags of [
      ['--snapchat-type', 'REEL'],
      ['--snapchat-duration', 'ONE_MONTH'],
    ]) {
      await expect(run(['post', 'create', '-t', 'Hi', '-m', 'https://cdn/teaser.mp4', '-a', 'sc_1', ...flags, '--print-body'])).rejects.toMatchObject(
        {
          exitCode: 2,
        }
      );
    }
  });

  it('sends a config_SNAPCHAT column as the batch snapchatConfigs', async () => {
    const path = csvPath(
      ['text,scheduledAt,media,config_SNAPCHAT', 'Teaser,2026-12-18T09:00:00Z,https://cdn/teaser.mp4,"{""postType"":""spotlight""}"', ''].join('\n')
    );

    await run(['post', 'bulk', '--csv', path, '-a', 'sc_1', '-a', 'sc_2', '--print-body']);

    const [batch] = stdoutJson().data as Record<string, unknown>[];
    expect(batch).toMatchObject({
      platforms: ['SNAPCHAT'],
      snapchatConnectionIds: ['sc_1', 'sc_2'],
      snapchatConfigs: [
        { connectionId: 'sc_1', postType: 'SPOTLIGHT' },
        { connectionId: 'sc_2', postType: 'SPOTLIGHT' },
      ],
    });
  });

  it('keeps the stored story duration of each Snapchat account when --alt resends the targets with a new post type', async () => {
    vi.mocked(client.getPost).mockResolvedValue({
      id: 'post_1',
      status: 'SCHEDULED',
      contentType: 'VIDEO',
      timezone: 'UTC',
      mediaUrls: ['https://cdn/teaser.mp4'],
      platforms: [
        snapchatRow('pp_1', 'sc_1', { snapchatPostType: 'STORY', snapchatStoryDuration: 'TWO_DAYS' }),
        snapchatRow('pp_2', 'sc_2', { snapchatPostType: 'STORY', snapchatStoryDuration: 'ONE_DAY' }),
      ],
      createdAt: '',
      updatedAt: '',
      userId: 'u',
      mediaRetained: true,
      labels: [],
    });

    await run(['post', 'update', 'post_1', '--alt', 'Teaser frame', '--snapchat-type', 'SPOTLIGHT', '--print-body']);

    expect(stdoutJson().data).toMatchObject({
      platforms: ['SNAPCHAT'],
      snapchatConnectionIds: ['sc_1', 'sc_2'],
      snapchatConfigs: [
        { connectionId: 'sc_1', postType: 'SPOTLIGHT', storyDuration: 'TWO_DAYS' },
        { connectionId: 'sc_2', postType: 'SPOTLIGHT', storyDuration: 'ONE_DAY' },
      ],
    });
  });
});

describe('post edit-live', () => {
  const livePost = {
    id: 'post_1',
    status: 'COMPLETED',
    platforms: [{ id: 'pp_1', platform: 'YOUTUBE', accountName: 'Acme', editableFields: ['TEXT', 'TITLE', 'TAGS'] }],
  };

  it('sends only the fields given, with the text read from a file', async () => {
    vi.mocked(client.editPublishedPost).mockResolvedValue(livePost as never);
    const file = join(workspace, 'description.txt');
    writeFileSync(file, 'New description\nwith a second line\n');

    await run(['post', 'edit-live', 'post_1', 'pp_1', '--text-file', file, '--title', ' New title ', '--tag', 'launch', '--tag', 'demo', '--yes']);

    expect(client.editPublishedPost).toHaveBeenCalledWith('post_1', 'pp_1', {
      text: 'New description\nwith a second line',
      title: 'New title',
      tags: ['launch', 'demo'],
    });
    expect(stdoutJson()).toMatchObject({ ok: true, command: 'post.edit-live', data: { id: 'post_1' } });

    await run(['post', 'edit-live', 'post_1', 'pp_1', '--text', 'Only the caption', '--yes']);
    expect(client.editPublishedPost).toHaveBeenLastCalledWith('post_1', 'pp_1', { text: 'Only the caption' });
  });

  it('refuses a call with nothing to change, or two text sources, before asking the API', async () => {
    await expect(run(['post', 'edit-live', 'post_1', 'pp_1', '--yes'])).rejects.toMatchObject({ exitCode: 2 });
    await expect(run(['post', 'edit-live', 'post_1', 'pp_1', '--text', 'a', '--text-file', 'b.txt', '--yes'])).rejects.toMatchObject({
      exitCode: 2,
    });
    await expect(run(['post', 'edit-live', 'post_1', 'pp_1', '--title', '  ', '--yes'])).rejects.toMatchObject({ exitCode: 2 });

    expect(client.editPublishedPost).not.toHaveBeenCalled();
  });

  it('asks before changing a live post and stops without a terminal to ask on', async () => {
    vi.mocked(client.getPost).mockResolvedValue(livePost as never);

    await expect(run(['post', 'edit-live', 'post_1', 'pp_1', '--text', 'New caption'])).rejects.toMatchObject({ exitCode: 2 });

    expect(client.editPublishedPost).not.toHaveBeenCalled();
  });

  it.each([
    ['published_post_edit_unavailable', 502, 1, /may still have applied the edit/],
    ['published_post_edit_rate_limited', 429, 7, /Try again later/],
    ['published_post_gone', 409, 6, /no longer exists on the platform/],
    ['published_post_not_found', 404, 4, /post results/],
    ['published_post_edit_reconnect_required', 400, 5, /Reconnect the account/],
  ])('turns %s into its exit code and what to do next', async (code, status, exitCode, hint) => {
    vi.mocked(client.editPublishedPost).mockRejectedValue(new ApiError({ status, body: { statusCode: status, code, message: 'Refused' } }));

    await expect(run(['post', 'edit-live', 'post_1', 'pp_1', '--text', 'New caption', '--yes'])).rejects.toMatchObject({
      code,
      exitCode,
      message: 'Refused',
      hint: expect.stringMatching(hint),
    });
  });

  it('shows what each live entry can change in post results', async () => {
    setOutputMode('human');
    vi.mocked(client.listPostResults).mockResolvedValue({
      postId: 'post_1',
      status: 'COMPLETED',
      results: [
        { platformId: 'pp_1', platform: 'YOUTUBE', status: 'PUBLISHED', publishManually: false, editableFields: ['TEXT', 'TITLE', 'TAGS'] },
        { platformId: 'pp_2', platform: 'INSTAGRAM', status: 'PUBLISHED', publishManually: false, editableFields: [] },
      ],
    });

    await run(['post', 'results', 'post_1']);

    const output = written.join('');
    expect(output).toContain('EDITABLE');
    expect(output).toContain('TEXT, TITLE, TAGS');
    expect(output).toContain('edit live: adaptlypost post edit-live post_1 <platformId> --text <text>');
  });
});
