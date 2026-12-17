import { Command } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  checkSocialAccount,
  listPinterestBoards,
  listRedditSubreddits,
  listSocialAccounts,
  listWordPressCategories,
  listYouTubePlaylists,
  lookupLinkedInOrganization,
  moveSocialAccount,
  previewSocialAccountMove,
  removeSocialAccount,
  searchInstagramAudio,
  searchLinkedInFollowers,
} = vi.hoisted(() => ({
  checkSocialAccount: vi.fn(),
  listPinterestBoards: vi.fn(),
  listRedditSubreddits: vi.fn(),
  moveSocialAccount: vi.fn(),
  previewSocialAccountMove: vi.fn(),
  listSocialAccounts: vi.fn(),
  listWordPressCategories: vi.fn(),
  listYouTubePlaylists: vi.fn(),
  lookupLinkedInOrganization: vi.fn(),
  removeSocialAccount: vi.fn(),
  searchInstagramAudio: vi.fn(),
  searchLinkedInFollowers: vi.fn(),
}));

vi.mock('../../src/api/client.js', () => ({
  checkSocialAccount,
  listPinterestBoards,
  listRedditSubreddits,
  moveSocialAccount,
  previewSocialAccountMove,
  listSocialAccounts,
  listWordPressCategories,
  listYouTubePlaylists,
  lookupLinkedInOrganization,
  removeSocialAccount,
  searchInstagramAudio,
  searchLinkedInFollowers,
}));

import {
  accountHandle,
  accountNote,
  audioArtist,
  formatAudioLength,
  normalizeAudioType,
  filterAccounts,
  findAccount,
  needsReauthorisation,
  normalizeLinkedInFollowerQuery,
  normalizeLinkedInOrganizationQuery,
  registerAccountCommands,
  withLinkedInFollowerHint,
  withLinkedInOrganizationHint,
} from '../../src/commands/account.js';
import type { SocialAccount } from '../../src/api/types.js';
import { ApiError, setOutputMode } from '../../src/core/index.js';
import { setInteractive } from '../../src/core/prompt.js';

const account = (overrides: Partial<SocialAccount> = {}): SocialAccount =>
  ({
    id: 'acc_1',
    platform: 'LINKEDIN',
    displayName: 'Ada Lovelace',
    username: 'ada',
    avatarUrl: null,
    status: 'active',
    ...overrides,
  }) as SocialAccount;

const page = (overrides: Partial<SocialAccount> = {}): SocialAccount =>
  account({ id: 'acc_fb', platform: 'FACEBOOK', pageId: 'fb_page_91c', username: undefined, ...overrides });

const buildProgram = (): Command => {
  const program = new Command();
  program.exitOverride();
  program.option('-y, --yes');
  registerAccountCommands(program);
  return program;
};

const accountsCommand = (program: Command): Command => program.commands.find((command) => command.name() === 'accounts') as Command;

const run = (args: string[]): Promise<unknown> => buildProgram().parseAsync(['node', 'adaptlypost', 'accounts', ...args]);

let stdout: string[];
let stderr: string[];

beforeEach(() => {
  checkSocialAccount.mockReset();
  listPinterestBoards.mockReset();
  listRedditSubreddits.mockReset();
  moveSocialAccount.mockReset();
  previewSocialAccountMove.mockReset();
  listSocialAccounts.mockReset();
  listWordPressCategories.mockReset();
  listYouTubePlaylists.mockReset();
  lookupLinkedInOrganization.mockReset();
  removeSocialAccount.mockReset();
  searchInstagramAudio.mockReset();
  searchLinkedInFollowers.mockReset();
  setOutputMode('machine');
  setInteractive(false);
  stdout = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  stderr = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
});

describe('registerAccountCommands', () => {
  it('registers every accounts verb in order', () => {
    expect(accountsCommand(buildProgram()).commands.map((command) => command.name())).toEqual([
      'list',
      'view',
      'check',
      'remove',
      'instagram-audio',
      'pinterest-boards',
      'reddit-subreddits',
      'move-preview',
      'move',
      'youtube-playlists',
      'wordpress-categories',
      'linkedin-organization',
      'linkedin-followers',
    ]);
  });
});

describe('accounts instagram-audio', () => {
  const instagram = (overrides: Partial<SocialAccount> = {}): SocialAccount =>
    account({ id: 'ig_1', platform: 'INSTAGRAM', supportsInstagramAudio: true, ...overrides });

  it('searches music by default and prints the API payload', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [instagram()] });
    searchInstagramAudio.mockResolvedValue({
      audio: [{ audioId: '901', audioType: 'music', title: 'Sunrise', displayArtist: 'Ada', durationMs: 95_000 }],
    });

    await run(['instagram-audio', 'ig_1', '--search', ' sunrise ']);

    expect(searchInstagramAudio).toHaveBeenCalledWith('ig_1', { audioType: 'music', searchQuery: 'sunrise' });
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.instagram-audio',
      data: [{ audioId: '901', title: 'Sunrise' }],
      meta: { total: 1 },
    });
  });

  it('asks for trending original sounds when there is no search', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [instagram()] });
    searchInstagramAudio.mockResolvedValue({ audio: [] });

    await run(['instagram-audio', 'ig_1', '--type', 'original-sound']);

    expect(searchInstagramAudio).toHaveBeenCalledWith('ig_1', { audioType: 'original_sound', searchQuery: undefined });
  });

  it('refuses other platforms, accounts without audio support and long searches before calling the API', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account(), instagram({ id: 'ig_2', supportsInstagramAudio: false })] });

    await expect(run(['instagram-audio', 'acc_1'])).rejects.toThrow(/no Instagram audio/);
    await expect(run(['instagram-audio', 'ig_2'])).rejects.toThrow(/cannot add audio/);
    await expect(run(['instagram-audio', 'ig_2', '--search', 'x'.repeat(101)])).rejects.toThrow(/limit is 100/);
    await expect(run(['instagram-audio', 'ig_2', '--type', 'podcast'])).rejects.toThrow(/Unknown audio type/);
    expect(searchInstagramAudio).not.toHaveBeenCalled();
  });

  it('formats the audio type, artist and length', () => {
    expect(normalizeAudioType('Original Sound')).toBe('original_sound');
    expect(audioArtist({ audioId: '1', audioType: 'original_sound', title: 'Original audio', igUsername: 'ada' })).toBe('@ada');
    expect(audioArtist({ audioId: '1', audioType: 'music', title: 'Morning Run', displayArtist: 'Ada' })).toBe('Ada');
    expect(formatAudioLength(65_400)).toBe('1:05');
    expect(formatAudioLength(undefined)).toBe('—');
  });
});

describe('accounts pinterest-boards', () => {
  const pinterest = (overrides: Partial<SocialAccount> = {}): SocialAccount => account({ id: 'pin_1', platform: 'PINTEREST', ...overrides });

  const boards = [
    { id: '549755885175', name: 'Recipes', description: 'Weeknight dinners', privacy: 'PUBLIC', pinCount: 42 },
    { id: '549755885176', name: 'Drafts', privacy: 'SECRET' },
  ];

  it('lists the boards of the account and prints the API payload', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [pinterest()] });
    listPinterestBoards.mockResolvedValue({ boards });

    await run(['pinterest-boards', 'pin_1']);

    expect(listPinterestBoards).toHaveBeenCalledWith('pin_1');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.pinterest-boards',
      data: boards,
      meta: { total: 2, hasMore: false },
    });
  });

  it('prints a table with the full board id, privacy and pin count', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [pinterest()] });
    listPinterestBoards.mockResolvedValue({ boards });
    setOutputMode('human');

    await run(['pinterest-boards', 'pin_1']);

    const lines = stdout.join('').split('\n');
    expect(lines[0]).toMatch(/^BOARD ID\s+NAME\s+PRIVACY\s+PINS$/);
    expect(lines[1]).toMatch(/^549755885175\s+Recipes\s+public\s+42$/);
    expect(lines[2]).toMatch(/^549755885176\s+Drafts\s+secret\s+—$/);
    expect(stdout.join('')).toContain('2 boards');
    expect(stderr.join('')).toContain('--pinterest-board <boardId>');
    expect(stderr.join('')).toContain('--pinterest-board-name');
  });

  it('says what a post does when the account has no boards', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [pinterest()] });
    listPinterestBoards.mockResolvedValue({ boards: [] });
    setOutputMode('human');

    await run(['pinterest-boards', 'pin_1']);

    expect(stdout.join('')).toContain('This Pinterest account has no boards.');
    expect(stderr.join('')).toContain('board named AdaptlyPost');
  });

  it('refuses other platforms and unknown ids before calling the API', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account(), pinterest()] });

    await expect(run(['pinterest-boards', 'acc_1'])).rejects.toThrow(/no Pinterest boards/);
    await expect(run(['pinterest-boards', 'pin_missing'])).rejects.toThrow(/No account with id/);
    expect(listPinterestBoards).not.toHaveBeenCalled();
  });
});

describe('accounts reddit-subreddits', () => {
  const reddit = (overrides: Partial<SocialAccount> = {}): SocialAccount => account({ id: 'rd_1', platform: 'REDDIT', ...overrides });

  const subreddits = [
    {
      name: 'SaaS',
      allowImages: true,
      allowVideos: false,
      allowGalleries: null,
      isFlairRequired: true,
      flairs: [{ id: 'f_launch', text: 'Launch' }],
    },
  ];

  it('prints a table of what each subreddit allows and its flair ids', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [reddit()] });
    listRedditSubreddits.mockResolvedValue({ subreddits });
    setOutputMode('human');

    await run(['reddit-subreddits', 'rd_1']);

    const lines = stdout.join('').split('\n');
    expect(listRedditSubreddits).toHaveBeenCalledWith('rd_1');
    expect(lines[0]).toMatch(/^SUBREDDIT\s+IMAGES\s+VIDEOS\s+GALLERIES\s+FLAIR\s+FLAIRS$/);
    expect(lines[1]).toMatch(/^SaaS\s+yes\s+no\s+—\s+required\s+Launch \(f_launch\)$/);
    expect(stderr.join('')).toContain('--reddit-flair <flairId>');
  });

  it('refuses other platforms before calling the API', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account(), reddit()] });

    await expect(run(['reddit-subreddits', 'acc_1'])).rejects.toThrow(/no subreddits/);
    expect(listRedditSubreddits).not.toHaveBeenCalled();
  });
});

describe('accounts move', () => {
  const preview = {
    id: 'acc_1',
    platform: 'LINKEDIN',
    displayName: 'Ada Lovelace',
    workspaceId: 'ws_2',
    movingPostCount: 4,
    splittingPostCount: 1,
  };

  it('previews a move into the named workspace', async () => {
    previewSocialAccountMove.mockResolvedValue(preview);

    await run(['move-preview', 'acc_1', '--workspace', ' ws_2 ']);

    expect(previewSocialAccountMove).toHaveBeenCalledWith('acc_1', 'ws_2');
    expect(JSON.parse(stdout.join(''))).toMatchObject({ command: 'accounts.move-preview', data: preview });
  });

  it('moves the account under --yes without asking', async () => {
    moveSocialAccount.mockResolvedValue({ ...preview, moved: true });

    await run(['move', 'acc_1', '--workspace', 'ws_2', '--yes']);

    expect(previewSocialAccountMove).not.toHaveBeenCalled();
    expect(moveSocialAccount).toHaveBeenCalledWith('acc_1', 'ws_2');
    expect(JSON.parse(stdout.join(''))).toMatchObject({ command: 'accounts.move', data: { moved: true } });
  });

  it('asks first with what would move, and fails with exit 2 when it cannot ask', async () => {
    previewSocialAccountMove.mockResolvedValue(preview);

    await expect(run(['move', 'acc_1', '--workspace', 'ws_2'])).rejects.toMatchObject({ exitCode: 2 });
    expect(previewSocialAccountMove).toHaveBeenCalledWith('acc_1', 'ws_2');
    expect(moveSocialAccount).not.toHaveBeenCalled();
  });

  it('needs --workspace before calling the API', async () => {
    await expect(run(['move', 'acc_1', '--yes'])).rejects.toThrow(/--workspace <id> is required/);
    await expect(run(['move-preview', 'acc_1'])).rejects.toThrow(/--workspace <id> is required/);
    expect(moveSocialAccount).not.toHaveBeenCalled();
    expect(previewSocialAccountMove).not.toHaveBeenCalled();
  });
});

describe('accounts youtube-playlists', () => {
  const youtube = (overrides: Partial<SocialAccount> = {}): SocialAccount => account({ id: 'yt_1', platform: 'YOUTUBE', ...overrides });

  const playlists = [
    { id: 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf', title: 'Tutorials', privacyStatus: 'public', itemCount: 12 },
    { id: 'PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', title: 'Drafts', privacyStatus: 'private' },
  ];

  it('lists the playlists of the channel and prints the API payload', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [youtube()] });
    listYouTubePlaylists.mockResolvedValue({ playlists });

    await run(['youtube-playlists', 'yt_1']);

    expect(listYouTubePlaylists).toHaveBeenCalledWith('yt_1');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.youtube-playlists',
      data: playlists,
      meta: { total: 2, hasMore: false },
    });
  });

  it('prints a table with the full playlist id, privacy and video count', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [youtube()] });
    listYouTubePlaylists.mockResolvedValue({ playlists });
    setOutputMode('human');

    await run(['youtube-playlists', 'yt_1']);

    const lines = stdout.join('').split('\n');
    expect(lines[0]).toMatch(/^PLAYLIST ID\s+TITLE\s+PRIVACY\s+VIDEOS$/);
    expect(lines[1]).toMatch(/^PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf\s+Tutorials\s+public\s+12$/);
    expect(lines[2]).toMatch(/^PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG\s+Drafts\s+private\s+—$/);
    expect(stdout.join('')).toContain('2 playlists');
    expect(stderr.join('')).toContain('"playlistId"');
  });

  it('says what a post does when the channel has no playlists', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [youtube()] });
    listYouTubePlaylists.mockResolvedValue({ playlists: [] });
    setOutputMode('human');

    await run(['youtube-playlists', 'yt_1']);

    expect(stdout.join('')).toContain('This YouTube channel has no playlists.');
    expect(stderr.join('')).toContain('without adding it to a playlist');
  });

  it('refuses other platforms and unknown ids before calling the API', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account(), youtube()] });

    await expect(run(['youtube-playlists', 'acc_1'])).rejects.toThrow(/no YouTube playlists/);
    await expect(run(['youtube-playlists', 'yt_missing'])).rejects.toThrow(/No account with id/);
    expect(listYouTubePlaylists).not.toHaveBeenCalled();
  });
});

describe('accounts wordpress-categories', () => {
  const wordpress = (overrides: Partial<SocialAccount> = {}): SocialAccount => account({ id: 'wp_1', platform: 'WORDPRESS', ...overrides });

  const categories = [
    { id: 12, name: 'News', parentId: 3 },
    { id: 3, name: 'Updates', parentId: null },
  ];

  it('lists the categories of the site and prints the API payload', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [wordpress()] });
    listWordPressCategories.mockResolvedValue({ categories });

    await run(['wp-categories', 'wp_1']);

    expect(listWordPressCategories).toHaveBeenCalledWith('wp_1');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.wordpress-categories',
      data: categories,
      meta: { total: 2, hasMore: false },
    });
  });

  it('prints a table with the category id, name and parent id', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [wordpress()] });
    listWordPressCategories.mockResolvedValue({ categories });
    setOutputMode('human');

    await run(['wordpress-categories', 'wp_1']);

    const lines = stdout.join('').split('\n');
    expect(lines[0]).toMatch(/^CATEGORY ID\s+NAME\s+PARENT ID$/);
    expect(lines[1]).toMatch(/^12\s+News\s+3$/);
    expect(lines[2]).toMatch(/^3\s+Updates\s+—$/);
    expect(stdout.join('')).toContain('2 categories');
    expect(stderr.join('')).toContain('--wordpress-category <categoryId>');
  });

  it('refuses other platforms and unknown ids before calling the API', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account(), wordpress()] });

    await expect(run(['wordpress-categories', 'acc_1'])).rejects.toThrow(/no WordPress categories/);
    await expect(run(['wordpress-categories', 'wp_missing'])).rejects.toThrow(/No account with id/);
    expect(listWordPressCategories).not.toHaveBeenCalled();
  });
});

describe('accounts linkedin-organization', () => {
  const organization = {
    id: '2414183',
    name: 'Devtestco',
    vanityName: 'devtestco',
    urn: 'urn:li:organization:2414183',
    mention: '@[Devtestco](urn:li:organization:2414183)',
  };

  it('looks the page up by its trimmed query and prints the API payload', async () => {
    lookupLinkedInOrganization.mockResolvedValue({ organization });

    await run(['linkedin-organization', ' https://www.linkedin.com/company/devtestco/ ']);

    expect(lookupLinkedInOrganization).toHaveBeenCalledWith({
      query: 'https://www.linkedin.com/company/devtestco/',
    });
    expect(listSocialAccounts).not.toHaveBeenCalled();
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.linkedin-organization',
      data: organization,
    });
  });

  it('says no page has that vanity name when the lookup finds none', async () => {
    lookupLinkedInOrganization.mockResolvedValue({ organization: null });
    setOutputMode('human');

    await run(['li-org', 'acm']);

    expect(stdout.join('')).toMatch(/No LinkedIn company page has that vanity name/);
  });

  it('prints the id, urn and mention, and where the mention goes', async () => {
    lookupLinkedInOrganization.mockResolvedValue({ organization: { ...organization, vanityName: null } });
    setOutputMode('human');

    await run(['li-org', '@devtestco']);

    const out = stdout.join('');
    expect(out.split('\n')[0]).toBe('Devtestco');
    expect(out).toMatch(/id\s+2414183/);
    expect(out).toMatch(/vanity name\s+—/);
    expect(out).toMatch(/urn\s+urn:li:organization:2414183/);
    expect(out).toContain('@[Devtestco](urn:li:organization:2414183)');
    expect(stderr.join('')).toContain('--text-for "LINKEDIN=…"');
  });

  it('refuses an empty or too long query before calling the API', async () => {
    await expect(run(['linkedin-organization', '  '])).rejects.toThrow(/query is empty/);
    await expect(run(['linkedin-organization', 'a'.repeat(301)])).rejects.toThrow(/limit is 300/);
    expect(lookupLinkedInOrganization).not.toHaveBeenCalled();
    expect(normalizeLinkedInOrganizationQuery('a'.repeat(300))).toHaveLength(300);
  });

  it('adds what to do next to each lookup refusal', async () => {
    lookupLinkedInOrganization.mockRejectedValue(
      new ApiError({
        status: 400,
        body: {
          statusCode: 400,
          code: 'linkedin_organization_lookup_unavailable',
          message: 'No LinkedIn account of this workspace could look up the page',
        },
      })
    );

    await expect(run(['linkedin-organization', 'devtestco'])).rejects.toMatchObject({
      code: 'linkedin_organization_lookup_unavailable',
      message: 'No LinkedIn account of this workspace could look up the page',
      hint: expect.stringMatching(/Connect or reconnect a LinkedIn account/),
    });

    const invalid = withLinkedInOrganizationHint(
      new ApiError({ status: 400, body: { code: 'linkedin_organization_query_invalid', message: 'Invalid' } })
    ) as InstanceType<typeof ApiError>;
    expect(invalid.hint).toMatch(/linkedin\.com\/company\/acme/);
  });

  it('leaves other errors alone', () => {
    const other = new ApiError({ status: 403, body: { code: 'permission_denied', message: 'No' } });
    expect(withLinkedInOrganizationHint(other)).toBe(other);
  });
});

describe('accounts linkedin-followers', () => {
  const follower = {
    id: 'aBc_12-xY',
    urn: 'urn:li:person:aBc_12-xY',
    firstName: 'Bry',
    lastName: 'Bernabe',
    headline: 'Growth at Example',
    mention: '@[Bry Bernabe](urn:li:person:aBc_12-xY)',
  };

  it('searches the page by its trimmed query and prints the API payload', async () => {
    searchLinkedInFollowers.mockResolvedValue({ followers: [follower] });

    await run(['linkedin-followers', 'li_page', '--query', ' Bry Bernabe ']);

    expect(searchLinkedInFollowers).toHaveBeenCalledWith('li_page', { query: 'Bry Bernabe' });
    expect(listSocialAccounts).not.toHaveBeenCalled();
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.linkedin-followers',
      data: [follower],
    });
  });

  it('prints each follower with the mention, and where the mention goes', async () => {
    searchLinkedInFollowers.mockResolvedValue({ followers: [follower] });
    setOutputMode('human');

    await run(['li-followers', 'li_page', '--query', 'Bry']);

    const out = stdout.join('');
    expect(out).toContain('Bry Bernabe');
    expect(out).toContain('Growth at Example');
    expect(out).toContain('@[Bry Bernabe](urn:li:person:aBc_12-xY)');
    expect(stderr.join('')).toContain('--text-for "LINKEDIN=…"');
    expect(stderr.join('')).not.toContain('replace Full Name');
  });

  it('shows a mention to fill in when a profile URL lookup returns no name', async () => {
    searchLinkedInFollowers.mockResolvedValue({
      followers: [{ id: 'aBc_12-xY', urn: 'urn:li:person:aBc_12-xY', firstName: null, lastName: null, headline: null, mention: null }],
    });
    setOutputMode('human');

    await run(['li-followers', 'li_page', '--query', 'https://www.linkedin.com/in/bry/']);

    expect(stdout.join('')).toContain('@[Full Name](urn:li:person:aBc_12-xY)');
    expect(stderr.join('')).toContain('replace Full Name');
  });

  it('says nobody matches and how to find someone who does not follow', async () => {
    searchLinkedInFollowers.mockResolvedValue({ followers: [] });
    setOutputMode('human');

    await run(['li-followers', 'li_page', '--query', 'Nobody']);

    expect(stdout.join('')).toMatch(/No follower of this page matches "Nobody"/);
    expect(stderr.join('')).toMatch(/profile URL/);
  });

  it('refuses a missing or too long query before calling the API', async () => {
    await expect(run(['linkedin-followers', 'li_page'])).rejects.toThrow(/--query is required/);
    await expect(run(['linkedin-followers', 'li_page', '--query', '  '])).rejects.toThrow(/--query is required/);
    await expect(run(['linkedin-followers', 'li_page', '--query', 'a'.repeat(301)])).rejects.toThrow(/limit is 300/);
    expect(searchLinkedInFollowers).not.toHaveBeenCalled();
    expect(normalizeLinkedInFollowerQuery('a'.repeat(300))).toHaveLength(300);
  });

  it.each([
    [403, 'linkedin_follower_mentions_reconnect_required', /Reconnect it once/],
    [403, 'linkedin_follower_search_forbidden', /Reconnect the page as an admin/],
    [400, 'linkedin_follower_query_invalid', /linkedin\.com\/in\/handle/],
    [503, 'linkedin_follower_search_unavailable', /Try again later/],
  ])('adds what to do next to a %i %s refusal', async (status, code, expected) => {
    searchLinkedInFollowers.mockRejectedValue(new ApiError({ status, body: { statusCode: status, code, message: 'Refused' } }));

    await expect(run(['linkedin-followers', 'li_page', '--query', 'Bry'])).rejects.toMatchObject({
      code,
      message: 'Refused',
      hint: expect.stringMatching(expected),
    });
  });

  it('points a 404 at the LinkedIn company page ids and leaves other errors alone', () => {
    const missing = withLinkedInFollowerHint(new ApiError({ status: 404, body: { statusCode: 404, message: 'Account not found' } })) as InstanceType<
      typeof ApiError
    >;
    expect(missing.hint).toMatch(/accounts list --platform LINKEDIN/);

    const other = new ApiError({ status: 403, body: { code: 'permission_denied', message: 'No' } });
    expect(withLinkedInFollowerHint(other)).toBe(other);
  });
});

describe('accounts check', () => {
  it('re-checks a Facebook page by its page id', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [page()] });
    checkSocialAccount.mockResolvedValue({
      id: 'acc_fb',
      platform: 'FACEBOOK',
      displayName: 'Ada Lovelace',
      pageId: 'fb_page_91c',
      status: 'active',
      checkedAt: '2026-09-18T10:00:00.000Z',
    });

    await run(['check', 'fb_page_91c']);

    expect(checkSocialAccount).toHaveBeenCalledWith('acc_fb');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.check',
      data: { id: 'acc_fb', status: 'active', checkedAt: '2026-09-18T10:00:00.000Z' },
    });
  });

  it('refuses platforms that have no token check', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account()] });

    await expect(run(['check', 'acc_1'])).rejects.toThrow(/cannot be re-checked/);
    expect(checkSocialAccount).not.toHaveBeenCalled();
  });

  it('fails before calling the API when the id is unknown', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [page()] });

    await expect(run(['check', 'acc_missing'])).rejects.toThrow(/No account with id/);
    expect(checkSocialAccount).not.toHaveBeenCalled();
  });
});

describe('accounts remove', () => {
  it('removes a Facebook page by its page id under --yes', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [page()] });
    removeSocialAccount.mockResolvedValue({
      id: 'acc_fb',
      platform: 'FACEBOOK',
      displayName: 'Ada Lovelace',
      pageId: 'fb_page_91c',
      removed: true,
    });

    await run(['rm', 'fb_page_91c', '--yes']);

    expect(removeSocialAccount).toHaveBeenCalledWith('acc_fb');
    expect(JSON.parse(stdout.join(''))).toMatchObject({
      command: 'accounts.remove',
      data: { id: 'acc_fb', removed: true },
    });
  });

  it('asks first, and fails with exit 2 when it cannot ask', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account()] });

    await expect(run(['remove', 'acc_1'])).rejects.toMatchObject({ exitCode: 2 });
    expect(removeSocialAccount).not.toHaveBeenCalled();
  });

  it('fails before calling the API when the id is unknown', async () => {
    listSocialAccounts.mockResolvedValue({ accounts: [account()] });

    await expect(run(['remove', 'acc_missing', '--yes'])).rejects.toThrow(/No account with id/);
    expect(removeSocialAccount).not.toHaveBeenCalled();
  });
});

describe('account helpers', () => {
  it('treats only unauthorized accounts as needing a reconnect', () => {
    expect(needsReauthorisation(account({ status: 'unauthorized' }))).toBe(true);
    expect(needsReauthorisation(account())).toBe(false);
  });

  it('prefixes a bare username with @ and leaves an existing one alone', () => {
    expect(accountHandle(account({ username: 'ada' }))).toBe('@ada');
    expect(accountHandle(account({ username: '@ada' }))).toBe('@ada');
    expect(accountHandle(page())).toBe('—');
  });

  it('shows the platform reason ahead of the page id', () => {
    expect(accountNote(page({ status: 'unauthorized', unauthorizedReason: 'Token expired' }))).toBe('Token expired');
    expect(accountNote(page())).toContain('page');
  });

  it('filters by platform and status together', () => {
    const accounts = [account(), page(), page({ id: 'acc_fb2', status: 'unauthorized' })];

    expect(filterAccounts(accounts, { platform: ['FACEBOOK'] })).toHaveLength(2);
    expect(filterAccounts(accounts, { platform: ['FACEBOOK'], status: 'unauthorized' })).toHaveLength(1);
  });

  it('finds an account by its id or its page id', () => {
    const accounts = [account(), page()];

    expect(findAccount(accounts, 'acc_fb')?.id).toBe('acc_fb');
    expect(findAccount(accounts, 'fb_page_91c')?.id).toBe('acc_fb');
    expect(findAccount(accounts, 'nope')).toBeUndefined();
  });
});
