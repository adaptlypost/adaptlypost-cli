import type { Command } from 'commander';

import {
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
} from '../api/client.js';
import {
  INSTAGRAM_AUDIO_SEARCH_MAX_LENGTH,
  INSTAGRAM_AUDIO_TYPES,
  LINKEDIN_FOLLOWER_QUERY_MAX_LENGTH,
  LINKEDIN_ORGANIZATION_QUERY_MAX_LENGTH,
  PLATFORM_TYPES,
  SOCIAL_ACCOUNT_STATUSES,
  type InstagramAudio,
  type InstagramAudioType,
  type LinkedInFollower,
  type LinkedInOrganization,
  type PinterestBoard,
  type PlatformType,
  type RedditSubreddit,
  type SocialAccount,
  type SocialAccountCheck,
  type SocialAccountMovePreview,
  type SocialAccountMoveResult,
  type SocialAccountRemoval,
  type SocialAccountStatus,
  type WordPressCategory,
  type YouTubePlaylist,
} from '../api/types.js';
import {
  ApiError,
  CliError,
  ExitCode,
  PRODUCT,
  formatId,
  hint,
  isApiError,
  isMachine,
  isQuiet,
  notFoundError,
  print,
  printKeyValues,
  printResult,
  printTable,
  promptConfirm,
  spinner,
  success,
  usageError,
  yellow,
  type Column,
  type GlobalOptions,
} from '../core/index.js';

export interface AccountListOptions {
  platform?: PlatformType[];
  status?: SocialAccountStatus;
}

export const normalizePlatform = (value: string): PlatformType => {
  const platform = value.trim().toUpperCase();
  if (!(PLATFORM_TYPES as readonly string[]).includes(platform)) {
    throw usageError(`Unknown platform "${value}"`, `valid platforms: ${PLATFORM_TYPES.join(', ')}`);
  }
  return platform as PlatformType;
};

export const normalizeAccountStatus = (value: string): SocialAccountStatus => {
  const status = value.trim().toLowerCase();
  if (!(SOCIAL_ACCOUNT_STATUSES as readonly string[]).includes(status)) {
    throw usageError(`Unknown status "${value}"`, `valid statuses: ${SOCIAL_ACCOUNT_STATUSES.join(', ')}`);
  }
  return status as SocialAccountStatus;
};

export const collectPlatform = (value: string, previous: PlatformType[] = []): PlatformType[] => [...previous, normalizePlatform(value)];

export const needsReauthorisation = (account: SocialAccount): boolean => account.status === 'unauthorized';

export const accountHandle = (account: SocialAccount): string => {
  if (!account.username) return '—';
  return account.username.startsWith('@') ? account.username : `@${account.username}`;
};

export const accountNote = (account: SocialAccount): string => {
  if (needsReauthorisation(account)) {
    return account.unauthorizedReason ?? 'needs reconnecting';
  }
  if (account.pageId) return `page ${formatId(account.pageId)}`;
  return '—';
};

export const filterAccounts = (accounts: readonly SocialAccount[], filters: AccountListOptions): SocialAccount[] =>
  accounts.filter((account) => {
    if (filters.platform && filters.platform.length > 0 && !filters.platform.includes(account.platform)) {
      return false;
    }
    if (filters.status && account.status !== filters.status) return false;
    return true;
  });

export const findAccount = (accounts: readonly SocialAccount[], id: string): SocialAccount | undefined =>
  accounts.find((account) => account.id === id || account.pageId === id);

const fetchAccounts = async (label: string): Promise<SocialAccount[]> => {
  const progress = isQuiet() || isMachine() ? null : spinner(label);
  try {
    const { accounts } = await listSocialAccounts();
    return accounts;
  } finally {
    progress?.stop();
  }
};

export const normalizeAudioType = (value: string): InstagramAudioType => {
  const audioType = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!(INSTAGRAM_AUDIO_TYPES as readonly string[]).includes(audioType)) {
    throw usageError(`Unknown audio type "${value}"`, `valid types: ${INSTAGRAM_AUDIO_TYPES.join(', ')}`);
  }
  return audioType as InstagramAudioType;
};

export const formatAudioLength = (durationMs: number | undefined): string => {
  if (durationMs === undefined || durationMs === null) return '—';
  const seconds = Math.round(durationMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export const audioArtist = (audio: InstagramAudio): string => {
  if (audio.displayArtist) return audio.displayArtist;
  if (audio.igUsername) return audio.igUsername.startsWith('@') ? audio.igUsername : `@${audio.igUsername}`;
  return '—';
};

const LIST_COLUMNS: Column<SocialAccount>[] = [
  { header: 'ID', value: (account) => formatId(account.id) },
  { header: 'PLATFORM', value: (account) => account.platform },
  { header: 'NAME', value: (account) => account.displayName || '—' },
  { header: 'HANDLE', value: (account) => accountHandle(account) },
  {
    header: 'STATUS',
    value: (account) => (needsReauthorisation(account) ? yellow(`! ${account.status}`) : account.status),
  },
  { header: 'NOTE', value: (account) => accountNote(account) },
];

const runList = async (options: AccountListOptions): Promise<void> => {
  const accounts = filterAccounts(await fetchAccounts('Loading accounts…'), options);

  if (isMachine()) {
    printResult('accounts.list', accounts, { total: accounts.length, hasMore: false });
    return;
  }

  if (accounts.length === 0) {
    print('No connected accounts match.');
    hint('connect one: adaptlypost connect create');
    return;
  }

  printTable(accounts, LIST_COLUMNS);

  const broken = accounts.filter(needsReauthorisation);
  const noun = accounts.length === 1 ? 'account' : 'accounts';

  print();
  print(broken.length > 0 ? `${accounts.length} ${noun} · ${broken.length} needs reconnecting` : `${accounts.length} ${noun}`);

  if (broken.length > 0) {
    hint('reconnect: adaptlypost open accounts');
  }
};

const runView = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list');
  }

  if (isMachine()) {
    printResult('accounts.view', account);
    return;
  }

  print(account.id);
  print();

  const entries: Array<[string, string]> = [
    ['platform', account.platform],
    ['name', account.displayName || '—'],
    ['handle', accountHandle(account)],
    ['status', account.status],
  ];

  if (account.pageId) entries.push(['page', account.pageId]);
  if (account.platform === 'INSTAGRAM' && account.supportsInstagramAudio !== undefined) {
    entries.push(['reel audio', account.supportsInstagramAudio ? 'yes' : 'no, reconnect the account through Facebook to add audio']);
  }
  if (account.unauthorizedReason) entries.push(['reason', account.unauthorizedReason]);
  if (account.avatarUrl) entries.push(['avatar', account.avatarUrl]);

  printKeyValues(entries);

  if (needsReauthorisation(account)) {
    print();
    print(yellow('! This account cannot publish until it is reconnected.'));
    hint('reconnect: adaptlypost open accounts');
  }
};

const runCheck = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list');
  }

  if (account.platform !== 'FACEBOOK') {
    throw usageError(`${account.platform} accounts cannot be re-checked`, 'only Facebook pages expose a token check');
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking Facebook…');
  let checked: SocialAccountCheck;
  try {
    checked = await checkSocialAccount(account.id);
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.check', checked);
    return;
  }

  const entries: Array<[string, string]> = [
    ['name', checked.displayName || '—'],
    ['status', checked.status],
    ['checked', checked.checkedAt],
  ];
  if (checked.unauthorizedReason) entries.push(['reason', checked.unauthorizedReason]);

  print(checked.id);
  print();
  printKeyValues(entries);
  print();

  if (checked.status === 'unauthorized') {
    print(yellow('! Facebook still rejects this token.'));
    hint('reconnect: adaptlypost open accounts');
  } else {
    print('Facebook accepts this token; the page can publish.');
  }
};

const runRemove = async (id: string, options: GlobalOptions): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list');
  }

  if (!options.yes) {
    const proceed = await promptConfirm(
      `Remove ${account.platform} account ${account.displayName || formatId(account.id)} from the workspace? ` +
        'Pending posts stop publishing to it.',
      { assumeYes: false }
    );
    if (!proceed) {
      throw new CliError('Cancelled.', { exitCode: ExitCode.CANCELLED });
    }
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Removing account…');
  let removed: SocialAccountRemoval;
  try {
    removed = await removeSocialAccount(account.id);
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.remove', removed);
    return;
  }

  success(`Removed  ${removed.displayName || formatId(removed.id)}`);
  hint('connect it again: adaptlypost connect create');
};

interface InstagramAudioOptions {
  type: InstagramAudioType;
  search?: string;
}

const AUDIO_COLUMNS: Column<InstagramAudio>[] = [
  { header: 'AUDIO ID', value: (audio) => audio.audioId },
  { header: 'TYPE', value: (audio) => (audio.audioType === 'original_sound' ? 'original sound' : audio.audioType) },
  { header: 'TITLE', value: (audio) => audio.title || '—' },
  { header: 'ARTIST', value: audioArtist },
  { header: 'LENGTH', value: (audio) => formatAudioLength(audio.durationMs), align: 'right' },
];

const runInstagramAudio = async (id: string, options: InstagramAudioOptions): Promise<void> => {
  const searchQuery = options.search?.trim() || undefined;
  if (searchQuery && searchQuery.length > INSTAGRAM_AUDIO_SEARCH_MAX_LENGTH) {
    throw usageError(`--search is ${searchQuery.length} characters; the limit is ${INSTAGRAM_AUDIO_SEARCH_MAX_LENGTH}`);
  }

  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list --platform INSTAGRAM');
  }

  if (account.platform !== 'INSTAGRAM') {
    throw usageError(`${account.platform} accounts have no Instagram audio`, 'pass an INSTAGRAM account id');
  }

  if (account.supportsInstagramAudio === false) {
    throw usageError(
      'This Instagram account cannot add audio to reels',
      'Meta only allows it for accounts connected through Facebook; reconnect it that way in AdaptlyPost'
    );
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking Instagram…');
  let audio: InstagramAudio[];
  try {
    ({ audio } = await searchInstagramAudio(account.id, { audioType: options.type, searchQuery }));
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.instagram-audio', audio, { total: audio.length, hasMore: false });
    return;
  }

  if (audio.length === 0) {
    print(searchQuery ? `No ${options.type.replace('_', ' ')} matches "${searchQuery}".` : 'Nothing trending right now.');
    return;
  }

  printTable(audio, AUDIO_COLUMNS);
  print();
  print(`${audio.length} ${searchQuery ? `results for "${searchQuery}"` : 'trending'}`);
  hint('add one to a reel: adaptlypost post create --ig-type REEL --ig-audio <audioId> …');
};

const BOARD_COLUMNS: Column<PinterestBoard>[] = [
  { header: 'BOARD ID', value: (board) => board.id, align: 'left' },
  { header: 'NAME', value: (board) => board.name || '—' },
  { header: 'PRIVACY', value: (board) => board.privacy?.toLowerCase() ?? '—' },
  { header: 'PINS', value: (board) => board.pinCount ?? '—', align: 'right' },
];

const runPinterestBoards = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list --platform PINTEREST');
  }

  if (account.platform !== 'PINTEREST') {
    throw usageError(`${account.platform} accounts have no Pinterest boards`, 'pass a PINTEREST account id');
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking Pinterest…');
  let boards: PinterestBoard[];
  try {
    ({ boards } = await listPinterestBoards(account.id));
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.pinterest-boards', boards, { total: boards.length, hasMore: false });
    return;
  }

  if (boards.length === 0) {
    print('This Pinterest account has no boards.');
    hint('a post without --pinterest-board creates a public board named AdaptlyPost and pins to it');
    return;
  }

  printTable(boards, BOARD_COLUMNS);
  print();
  print(`${boards.length} ${boards.length === 1 ? 'board' : 'boards'}`);
  hint('pin to one: adaptlypost post create --pinterest-board <boardId> or --pinterest-board-name "<name>" …');
};

const allowedCell = (allowed: boolean | null): string => {
  if (allowed === null) return '—';
  return allowed ? 'yes' : 'no';
};

const SUBREDDIT_COLUMNS: Column<RedditSubreddit>[] = [
  { header: 'SUBREDDIT', value: (subreddit) => subreddit.name, align: 'left' },
  { header: 'IMAGES', value: (subreddit) => allowedCell(subreddit.allowImages) },
  { header: 'VIDEOS', value: (subreddit) => allowedCell(subreddit.allowVideos) },
  { header: 'GALLERIES', value: (subreddit) => allowedCell(subreddit.allowGalleries) },
  { header: 'FLAIR', value: (subreddit) => (subreddit.isFlairRequired ? 'required' : 'optional') },
  {
    header: 'FLAIRS',
    value: (subreddit) => subreddit.flairs.map((flair) => `${flair.text} (${flair.id})`).join(', ') || '—',
  },
];

const runRedditSubreddits = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list --platform REDDIT');
  }

  if (account.platform !== 'REDDIT') {
    throw usageError(`${account.platform} accounts have no subreddits`, 'pass a REDDIT account id');
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking Reddit…');
  let subreddits: RedditSubreddit[];
  try {
    ({ subreddits } = await listRedditSubreddits(account.id));
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.reddit-subreddits', subreddits, { total: subreddits.length, hasMore: false });
    return;
  }

  if (subreddits.length === 0) {
    print('This Reddit account has no subreddits to post to.');
    hint('join or moderate a subreddit on Reddit, then list again');
    return;
  }

  printTable(subreddits, SUBREDDIT_COLUMNS);
  print();
  print(`${subreddits.length} ${subreddits.length === 1 ? 'subreddit' : 'subreddits'}`);
  hint('post to one: adaptlypost post create --reddit-subreddit <name> --reddit-title "<title>" [--reddit-flair <flairId>] …');
};

const moveCounts = (preview: SocialAccountMovePreview): Array<[string, string]> => [
  ['posts moving', String(preview.movingPostCount)],
  ['posts split', String(preview.splittingPostCount)],
];

const requireWorkspace = (workspace: string | undefined): string => {
  const workspaceId = workspace?.trim();
  if (!workspaceId) {
    throw usageError('--workspace <id> is required', 'list the workspaces with: adaptlypost workspace list');
  }
  return workspaceId;
};

const fetchMovePreview = async (id: string, workspaceId: string): Promise<SocialAccountMovePreview> => {
  const progress = isQuiet() || isMachine() ? null : spinner('Checking the move…');
  try {
    return await previewSocialAccountMove(id, workspaceId);
  } finally {
    progress?.stop();
  }
};

interface MoveOptions extends GlobalOptions {
  workspace?: string;
}

const runMovePreview = async (id: string, options: MoveOptions): Promise<void> => {
  const preview = await fetchMovePreview(id, requireWorkspace(options.workspace));

  if (isMachine()) {
    printResult('accounts.move-preview', preview);
    return;
  }

  print(`${preview.platform} ${preview.displayName || formatId(preview.id)} → workspace ${formatId(preview.workspaceId)}`);
  print();
  printKeyValues(moveCounts(preview));
  print();
  hint('the account takes its analytics, inbox, drafts and scheduled posts; posts shared with accounts that stay are split');
  hint(`move it: adaptlypost accounts move ${id} --workspace ${preview.workspaceId}`);
};

const runMove = async (id: string, options: MoveOptions): Promise<void> => {
  const workspaceId = requireWorkspace(options.workspace);

  if (!options.yes) {
    const preview = await fetchMovePreview(id, workspaceId);
    const proceed = await promptConfirm(
      `Move ${preview.platform} account ${preview.displayName || formatId(preview.id)} to workspace ${formatId(workspaceId)}? ` +
        `${preview.movingPostCount} posts move with it and ${preview.splittingPostCount} shared posts are split.`,
      { assumeYes: false }
    );
    if (!proceed) {
      throw new CliError('Cancelled.', { exitCode: ExitCode.CANCELLED });
    }
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Moving account…');
  let moved: SocialAccountMoveResult;
  try {
    moved = await moveSocialAccount(id, workspaceId);
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.move', moved);
    return;
  }

  success(`Moved  ${moved.displayName || formatId(moved.id)}`);
  printKeyValues([
    ['platform', moved.platform],
    ['workspace', moved.workspaceId],
  ]);
  hint('recurring posts and RSS feeds of this workspace keep running without it');
};

const PLAYLIST_COLUMNS: Column<YouTubePlaylist>[] = [
  { header: 'PLAYLIST ID', value: (playlist) => playlist.id, align: 'left' },
  { header: 'TITLE', value: (playlist) => playlist.title || '—' },
  { header: 'PRIVACY', value: (playlist) => playlist.privacyStatus?.toLowerCase() ?? '—' },
  { header: 'VIDEOS', value: (playlist) => playlist.itemCount ?? '—', align: 'right' },
];

const runYouTubePlaylists = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list --platform YOUTUBE');
  }

  if (account.platform !== 'YOUTUBE') {
    throw usageError(`${account.platform} accounts have no YouTube playlists`, 'pass a YOUTUBE account id');
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking YouTube…');
  let playlists: YouTubePlaylist[];
  try {
    ({ playlists } = await listYouTubePlaylists(account.id));
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.youtube-playlists', playlists, { total: playlists.length, hasMore: false });
    return;
  }

  if (playlists.length === 0) {
    print('This YouTube channel has no playlists.');
    hint('a post without playlistId uploads the video to the channel without adding it to a playlist');
    return;
  }

  printTable(playlists, PLAYLIST_COLUMNS);
  print();
  print(`${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`);
  hint(`add the video to one: adaptlypost post create --config 'YOUTUBE={"playlistId":"<playlistId>"}' …`);
};

const CATEGORY_COLUMNS: Column<WordPressCategory>[] = [
  { header: 'CATEGORY ID', value: (category) => category.id, align: 'left' },
  { header: 'NAME', value: (category) => category.name || '—' },
  { header: 'PARENT ID', value: (category) => category.parentId ?? '—', align: 'right' },
];

const runWordPressCategories = async (id: string): Promise<void> => {
  const account = findAccount(await fetchAccounts('Loading account…'), id);

  if (!account) {
    throw notFoundError(`No account with id "${id}" in this workspace`, 'list them with: adaptlypost accounts list --platform WORDPRESS');
  }

  if (account.platform !== 'WORDPRESS') {
    throw usageError(`${account.platform} accounts have no WordPress categories`, 'pass a WORDPRESS account id');
  }

  const progress = isQuiet() || isMachine() ? null : spinner('Asking the WordPress site…');
  let categories: WordPressCategory[];
  try {
    ({ categories } = await listWordPressCategories(account.id));
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.wordpress-categories', categories, { total: categories.length, hasMore: false });
    return;
  }

  if (categories.length === 0) {
    print('This WordPress site has no categories.');
    hint("a post without --wordpress-category goes to the site's default category");
    return;
  }

  printTable(categories, CATEGORY_COLUMNS);
  print();
  print(`${categories.length} ${categories.length === 1 ? 'category' : 'categories'}`);
  hint('file a post under one: adaptlypost post create --wordpress-category <categoryId> …');
};

export const LINKEDIN_ORGANIZATION_REFUSAL_HINTS: Record<string, string> = {
  linkedin_organization_query_invalid: 'Pass a company page URL such as https://www.linkedin.com/company/acme/, its vanity name (acme) or @acme.',
  linkedin_organization_lookup_unavailable: `No LinkedIn account in this workspace could run the lookup. Connect or reconnect a LinkedIn account on the Connectors page in ${PRODUCT.displayName}, ideally a company page you administer.`,
};

export function withLinkedInOrganizationHint(error: unknown): unknown {
  if (!isApiError(error)) return error;
  const extra = LINKEDIN_ORGANIZATION_REFUSAL_HINTS[error.code];
  if (extra === undefined) return error;
  return new ApiError({
    status: error.status,
    body: error.body,
    requestId: error.requestId,
    code: error.code,
    method: error.method,
    path: error.path,
    hint: extra,
    cause: error,
  });
}

export const normalizeLinkedInOrganizationQuery = (value: string): string => {
  const query = value.trim();
  if (query.length === 0) {
    throw usageError('The query is empty', 'pass a company page URL, its vanity name or @vanity');
  }
  if (query.length > LINKEDIN_ORGANIZATION_QUERY_MAX_LENGTH) {
    throw usageError(`The query is ${query.length} characters; the limit is ${LINKEDIN_ORGANIZATION_QUERY_MAX_LENGTH}`);
  }
  return query;
};

const runLinkedInOrganization = async (value: string): Promise<void> => {
  const query = normalizeLinkedInOrganizationQuery(value);

  const progress = isQuiet() || isMachine() ? null : spinner('Asking LinkedIn…');
  let organization: LinkedInOrganization | null;
  try {
    ({ organization } = await lookupLinkedInOrganization({ query }));
  } catch (error) {
    throw withLinkedInOrganizationHint(error);
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.linkedin-organization', organization);
    return;
  }

  if (!organization) {
    print('No LinkedIn company page has that vanity name.');
    hint('LinkedIn matches the exact vanity name, the part after linkedin.com/company/ in the page URL, so copy it from there');
    return;
  }

  print(organization.name || organization.id);
  print();
  printKeyValues([
    ['id', organization.id],
    ['vanity name', organization.vanityName ?? '—'],
    ['urn', organization.urn],
    ['mention', organization.mention],
  ]);
  print();
  hint('mention it in a LinkedIn post: paste the mention into -t as is, or into --text-for "LINKEDIN=…" when the post also goes to other platforms');
};

interface LinkedInFollowersOptions {
  query?: string;
}

const LINKEDIN_FOLLOWERS_EXAMPLE = 'accounts linkedin-followers <linkedin page id> --query "Bry Bernabe"';

export const LINKEDIN_FOLLOWER_REFUSAL_HINTS: Record<string, string> = {
  linkedin_follower_query_invalid:
    'Pass part of a name (at least 3 characters, no digits, at most one space, and at least 6 characters with a dot or a space) or a profile URL such as https://www.linkedin.com/in/handle/.',
  linkedin_follower_mentions_reconnect_required: `This page was connected before ${PRODUCT.displayName} asked LinkedIn for follower access. Reconnect it once on the Connectors page or through a connect link, then try again.`,
  linkedin_follower_search_forbidden: `LinkedIn refused, usually because whoever connected the page is no longer its admin. Reconnect the page as an admin on the Connectors page in ${PRODUCT.displayName}.`,
  linkedin_follower_search_unavailable: 'LinkedIn failed or timed out. Try again later.',
};

const LINKEDIN_FOLLOWER_NOT_FOUND_HINT = 'Pass the id of a LinkedIn company page from: adaptlypost accounts list --platform LINKEDIN';

export function withLinkedInFollowerHint(error: unknown): unknown {
  if (!isApiError(error)) return error;
  const extra = LINKEDIN_FOLLOWER_REFUSAL_HINTS[error.code] ?? (error.status === 404 ? LINKEDIN_FOLLOWER_NOT_FOUND_HINT : undefined);
  if (extra === undefined) return error;
  return new ApiError({
    status: error.status,
    body: error.body,
    requestId: error.requestId,
    code: error.code,
    method: error.method,
    path: error.path,
    hint: extra,
    cause: error,
  });
}

export const normalizeLinkedInFollowerQuery = (value: string | undefined): string => {
  const query = value?.trim() ?? '';
  if (query.length === 0) {
    throw usageError('--query is required', LINKEDIN_FOLLOWERS_EXAMPLE);
  }
  if (query.length > LINKEDIN_FOLLOWER_QUERY_MAX_LENGTH) {
    throw usageError(`--query is ${query.length} characters; the limit is ${LINKEDIN_FOLLOWER_QUERY_MAX_LENGTH}`);
  }
  return query;
};

const followerName = (follower: LinkedInFollower): string => [follower.firstName, follower.lastName].filter(Boolean).join(' ') || '—';

const FOLLOWER_COLUMNS: Column<LinkedInFollower>[] = [
  { header: 'NAME', value: followerName },
  { header: 'HEADLINE', value: (follower) => follower.headline || '—' },
  { header: 'MENTION', value: (follower) => follower.mention ?? `@[Full Name](${follower.urn})` },
];

const runLinkedInFollowers = async (id: string, options: LinkedInFollowersOptions): Promise<void> => {
  const query = normalizeLinkedInFollowerQuery(options.query);

  const progress = isQuiet() || isMachine() ? null : spinner('Asking LinkedIn…');
  let followers: LinkedInFollower[];
  try {
    ({ followers } = await searchLinkedInFollowers(id, { query }));
  } catch (error) {
    throw withLinkedInFollowerHint(error);
  } finally {
    progress?.stop();
  }

  if (isMachine()) {
    printResult('accounts.linkedin-followers', followers, { total: followers.length, hasMore: false });
    return;
  }

  if (followers.length === 0) {
    print(`No follower of this page matches "${query}".`);
    hint('a name search only finds people who follow the page; pass their profile URL to find anyone else');
    return;
  }

  printTable(followers, FOLLOWER_COLUMNS);
  print();
  print(`${followers.length} ${followers.length === 1 ? 'follower' : 'followers'}`);
  if (followers.some((follower) => follower.mention === null)) {
    hint('LinkedIn gives no name for a profile URL: replace Full Name with the name exactly as their profile shows it');
  }
  hint(
    'mention them in a LinkedIn post: paste the mention into -t as is, or into --text-for "LINKEDIN=…" when the post also goes to other platforms'
  );
};

export const registerAccountCommands = (program: Command): void => {
  const accounts = program.command('accounts').alias('account').description('connected social accounts');

  accounts
    .command('list')
    .alias('ls')
    .description('list the connected social accounts')
    .option('--platform <platform>', `filter by platform, repeatable: ${PLATFORM_TYPES.join(', ')}`, collectPlatform, [] as PlatformType[])
    .option('--status <status>', `filter by status: ${SOCIAL_ACCOUNT_STATUSES.join(', ')}`, normalizeAccountStatus)
    .action(async (options: AccountListOptions) => {
      await runList(options);
    });

  accounts
    .command('view <id>')
    .alias('get')
    .description('show one account by its id or Facebook page id')
    .action(async (id: string) => {
      await runView(id);
    });

  accounts
    .command('check <id>')
    .description('ask Facebook whether a page token still works (Facebook pages only)')
    .action(async (id: string) => {
      await runCheck(id);
    });

  accounts
    .command('remove <id>')
    .alias('rm')
    .description('disconnect an account from the workspace by its id or Facebook page id')
    .action(async (id: string, _options: GlobalOptions, command: Command) => {
      await runRemove(id, command.optsWithGlobals() as GlobalOptions);
    });

  accounts
    .command('instagram-audio <id>')
    .alias('ig-audio')
    .description('search the music and original sounds an Instagram account can add to a reel; trending audio without --search')
    .option('--type <type>', `${INSTAGRAM_AUDIO_TYPES.join(' or ')}`, normalizeAudioType, 'music' as InstagramAudioType)
    .option('--search <query>', `keyword filter, up to ${INSTAGRAM_AUDIO_SEARCH_MAX_LENGTH} characters`)
    .action(async (id: string, options: InstagramAudioOptions) => {
      await runInstagramAudio(id, options);
    });

  accounts
    .command('pinterest-boards <id>')
    .description('list the boards a Pinterest account can pin to, secret boards included')
    .action(async (id: string) => {
      await runPinterestBoards(id);
    });

  accounts
    .command('reddit-subreddits <id>')
    .description('list the subreddits a Reddit account can post to, with what each allows and its flairs')
    .action(async (id: string) => {
      await runRedditSubreddits(id);
    });

  accounts
    .command('move-preview <id>')
    .description('show what moving an account to another workspace of the organization would take along')
    .option('--workspace <id>', 'workspace to move the account to, from: workspace list')
    .action(async (id: string, _options: MoveOptions, command: Command) => {
      await runMovePreview(id, command.optsWithGlobals() as MoveOptions);
    });

  accounts
    .command('move <id>')
    .description(
      'move an account, with its analytics, inbox, drafts and scheduled posts, to another workspace of the organization. Needs an organization owner or admin key'
    )
    .option('--workspace <id>', 'workspace to move the account to, from: workspace list')
    .action(async (id: string, _options: MoveOptions, command: Command) => {
      await runMove(id, command.optsWithGlobals() as MoveOptions);
    });

  accounts
    .command('youtube-playlists <id>')
    .description('list the playlists of a YouTube channel, private and unlisted ones included')
    .action(async (id: string) => {
      await runYouTubePlaylists(id);
    });

  accounts
    .command('wordpress-categories <id>')
    .alias('wp-categories')
    .description('list the categories of a WordPress site, to pass their ids to post create --wordpress-category')
    .action(async (id: string) => {
      await runWordPressCategories(id);
    });

  accounts
    .command('linkedin-organization <query>')
    .alias('li-org')
    .description('look up a LinkedIn company page by its URL, vanity name or @vanity, for the mention to put in a LinkedIn post')
    .action(async (query: string) => {
      await runLinkedInOrganization(query);
    });

  accounts
    .command('linkedin-followers <id>')
    .alias('li-followers')
    .description('search the people who follow a LinkedIn company page, by name or profile URL, for the mention to put in a LinkedIn post')
    .option('--query <text>', `part of a follower's name or a LinkedIn profile URL, up to ${LINKEDIN_FOLLOWER_QUERY_MAX_LENGTH} characters`)
    .action(async (id: string, options: LinkedInFollowersOptions) => {
      await runLinkedInFollowers(id, options);
    });
};
