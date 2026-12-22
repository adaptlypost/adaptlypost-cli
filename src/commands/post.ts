import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { Command } from 'commander';

import {
  bulkSchedulePosts,
  createPost,
  deletePost,
  editPublishedPost,
  getPost,
  listPinterestBoards,
  listPostResults,
  listPosts,
  listSocialAccounts,
  markPostPosted,
  publishDraft,
  retryFailedPlatforms,
  setPostLabels,
  unschedulePost,
  updatePost,
  validateBulkPosts,
  validatePost,
} from '../api/client.js';
import {
  CONTENT_TYPES,
  FACEBOOK_CAROUSEL_CARDS_MAX,
  FACEBOOK_IMAGE_LAYOUTS,
  FIRST_COMMENT_MAX_DELAY_MINUTES,
  FIRST_COMMENT_MAX_IMAGES,
  FIRST_COMMENT_MAX_LENGTH,
  GOOGLE_BUSINESS_CALL_TO_ACTION_TYPES,
  GOOGLE_BUSINESS_TOPIC_TYPES,
  INSTAGRAM_TRIAL_GRADUATIONS,
  LINK_CARD_MAX_LENGTH,
  META_POST_TYPES,
  POSTING_QUEUE_POSITIONS,
  POST_STATUSES,
  RECURRENCE_FREQUENCIES,
  REDDIT_LINK_MAX_LENGTH,
  REDDIT_POST_TARGETS,
  REDDIT_TITLE_MAX_LENGTH,
  SNAPCHAT_POST_TYPES,
  SNAPCHAT_STORY_DURATIONS,
  THREAD_MAX_REPLIES,
  THREAD_PLATFORMS,
  THREAD_REPLY_MAX_IMAGES,
  THREAD_REPLY_USUAL_LENGTH,
  THREADS_TOPIC_TAG_MAX_LENGTH,
  TIKTOK_PRIVACY_LEVELS,
  TUMBLR_SOURCE_URL_MAX_LENGTH,
  TUMBLR_TAGS_MAX,
  TUMBLR_TAG_MAX_LENGTH,
  TUMBLR_TITLE_MAX_LENGTH,
  WORDPRESS_CATEGORIES_MAX,
  WORDPRESS_EXCERPT_MAX_LENGTH,
  WORDPRESS_TAGS_MAX,
  WORDPRESS_TAG_MAX_LENGTH,
  WORDPRESS_TITLE_MAX_LENGTH,
  type BulkPostInput,
  type BulkPostResult,
  type BulkSchedulePostsRequest,
  type ContentType,
  type EditPublishedPostRequest,
  type MarkPostedRequest,
  type PinterestBoard,
  type PinterestPostConfig,
  type PlatformFirstComment,
  type PlatformMedia,
  type PlatformText,
  type PlatformThreadReplies,
  type PlatformType,
  type PostAccountStatus,
  type PostIssue,
  type PostResult,
  type PostResultsResponse,
  type PostStatus,
  type PostTargets,
  type PostValidationReport,
  type PublishDraftRequest,
  type SocialAccount,
  type SocialPost,
  type SocialPostPlatform,
  type UpdatePostRequest,
  type Weekday,
} from '../api/types.js';
import {
  ApiError,
  CliError,
  ExitCode,
  assertTimeZone,
  dim,
  failure,
  formatAbsolute,
  formatDuration,
  formatId,
  formatRelative,
  green,
  hint,
  isApiError,
  isMachine,
  isQuiet,
  paginateAll,
  parseDuration,
  parseWhen,
  poll,
  print,
  printFieldHints,
  printKeyValues,
  printLines,
  printResult,
  printTable,
  profileDefaults,
  promptConfirm,
  readCsv,
  red,
  spinner,
  success,
  toIso,
  validateLimit,
  validateOffset,
  warn,
  yellow,
  type Cursor,
} from '../core/index.js';
import {
  RECURRENCE_MAX_INTERVAL,
  RECURRENCE_MAX_OCCURRENCES,
  CONFIG_FIELD,
  CONNECTION_FIELD,
  RECURRENCE_MIN_OCCURRENCES,
  assertCalendarDate,
  assertConfigKeys,
  assertExtrasFitPost,
  assertWholeNumberInRange,
  buildConfigs,
  buildPlatformExtras,
  buildPostBody,
  buildTargets,
  firstCommentMediaReferences,
  inferContentTypeFromReferences,
  isRemoteMedia,
  mergePostInput,
  normalizeAspectRatio,
  normalizeAspectRatioFit,
  normalizeWordPressStatus,
  normalizeContentType,
  normalizeFrequency,
  normalizePlatformName,
  normalizeQueuePosition,
  normalizeRedditPostTarget,
  normalizeSnapchatPostType,
  normalizeSnapchatStoryDuration,
  normalizeWeekday,
  parsePostInput,
  pickPinterestBoard,
  platformMediaReferences,
  readSource,
  readStdin,
  setFirstComment,
  setFirstCommentDelay,
  setFirstCommentMedia,
  setPlatformAspectRatio,
  setPlatformMedia,
  setPlatformThumbnail,
  setThreadReplies,
  threadReplyMediaReferences,
  uploadLocalMedia,
  withFirstCommentMediaUrls,
  withPlatformMediaUrls,
  withThreadReplyMediaUrls,
  type PostInput,
  type TargetRouting,
  type ThreadReplyInput,
} from './post-input.js';
import { describeRecurrence } from './recurring.js';

const TERMINAL_PLATFORM_STATUSES = new Set(['PUBLISHED', 'FAILED', 'AWAITING_MANUAL']);
const TERMINAL_POST_STATUSES = new Set<PostStatus>(['COMPLETED', 'PARTIAL_FAILURE', 'FAILED']);
const BULK_CHUNK = 100;
const WATCH_LEAD_MS = 10_000;

const collect = (value: string, previous: string[]): string[] => [...previous, value];

const collectPlatform = (value: string, previous: PlatformType[]): PlatformType[] => [...previous, normalizePlatformName(value)];

const collectWeekday = (value: string, previous: Weekday[]): Weekday[] => {
  if (value.includes(',')) {
    throw new CliError(`--on takes one weekday, got "${value}".`, {
      exitCode: ExitCode.USAGE,
      hint: 'Repeat the flag: --on MONDAY --on THURSDAY',
    });
  }
  return [...previous, normalizeWeekday(value)];
};

const collectLabel = (value: string, previous: string[]): string[] => {
  if (value.includes(',')) {
    throw new CliError(`--label takes one label id, got "${value}".`, {
      exitCode: ExitCode.USAGE,
      hint: 'Repeat the flag: --label <labelId> --label <labelId>',
    });
  }
  return [...previous, value.trim()];
};

const parsePair = (value: string, flag: string): [string, string] => {
  const index = value.indexOf('=');
  if (index <= 0) {
    throw new CliError(`${flag} expects PLATFORM=value, got "${value}".`, {
      exitCode: ExitCode.USAGE,
    });
  }
  return [value.slice(0, index), value.slice(index + 1)];
};

const oneLine = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim() || '—';

const platformsOf = (post: SocialPost): PlatformType[] => [...new Set((post.platforms ?? []).map((target) => target.platform))];

interface GlobalOptions {
  yes?: boolean;
  quiet?: boolean;
  timezone?: string;
}

const resolveTimezone = (explicit?: string): string => {
  const timezone = explicit ?? profileDefaults().timezone ?? 'UTC';
  return assertTimeZone(timezone);
};

const whenCell = (post: SocialPost, timezone: string): string => {
  if (!post.scheduledAt) return '—';
  const date = new Date(post.scheduledAt);
  return `${formatRelative(date)}  ${formatAbsolute(date, { timezone, withZone: false })}`;
};

const clock = (date: Date, timezone: string): string => formatAbsolute(date, { timezone, seconds: true, withZone: false }).slice(11);

async function loadAccounts(quiet: boolean): Promise<SocialAccount[]> {
  const progress = quiet || isMachine() ? null : spinner('Loading accounts…');
  try {
    return (await listSocialAccounts()).accounts;
  } finally {
    progress?.stop();
  }
}

interface ContentOptions {
  text?: string;
  file?: string;
  platform: PlatformType[];
  type?: string;
  media: string[];
  alt: string[];
  thumbnail?: string;
  thumbnailMs?: string;
  at?: string;
  timezone?: string;
  draft?: boolean;
  account: string[];
  page: string[];
  textFor: string[];
  config: string[];
  tiktokPrivacy?: string;
  igType?: string;
  igTrial?: string;
  ytTitle?: string;
  ytAiGenerated?: boolean;
  ytAudioLanguage?: string;
  ytCaptionUrl?: string;
  ytCaptionLanguage?: string;
  ytScheduleOnYoutube?: boolean;
  pinterestBoard?: string;
  pinterestBoardName?: string;
  pinterestBoardSection?: string;
  pinterestBoardSectionName?: string;
  pinterestAiGenerated?: boolean;
  pinterestAiGeneratedPerson?: boolean;
  documentTitle?: string;
  liReshare?: string;
  liLink?: string;
  xQuote?: string;
  xAiGenerated?: boolean;
  threadsAiGenerated?: boolean;
  threadsTopic?: string;
  tumblrTag: string[];
  tumblrTitle?: string;
  tumblrSourceUrl?: string;
  redditTarget?: string;
  redditSubreddit?: string;
  redditTitle?: string;
  redditFlair?: string;
  redditLink?: string;
  redditNsfw?: boolean;
  snapchatType?: string;
  snapchatDuration?: string;
  wordpressTitle?: string;
  wordpressExcerpt?: string;
  wordpressCategory: string[];
  wordpressTag: string[];
  wordpressStatus?: string;
  firstComment: string[];
  firstCommentDelay: string[];
  firstCommentMedia: string[];
  threadReply: string[];
  threadMedia: string[];
  thumbnailFor: string[];
  thumbnailMsFor: string[];
  mediaFor: string[];
  altFor: string[];
  aspectRatio: string[];
  fit: string[];
  igShareToStory?: boolean;
  igCollaborator: string[];
  igUserTag: string[];
  igAiGenerated?: boolean;
  igAudio?: string;
  igAudioTitle?: string;
  igAudioArtist?: string;
  igAudioVolume?: string;
  igVideoVolume?: string;
  fbShareToStory?: boolean;
  fbAiGenerated?: boolean;
  fbTextBackground?: string;
  fbLink?: string;
  fbLayout?: string;
  fbCard: string[];
  xKeepLinks?: boolean;
  label: string[];
  queue?: string;
  queuePosition?: string;
  publishManually: string[];
  gbpTopic?: string;
  gbpCta?: string;
  gbpCtaUrl?: string;
  gbpEventTitle?: string;
  gbpEventStart?: string;
  gbpEventEnd?: string;
  gbpCoupon?: string;
  gbpRedeemUrl?: string;
  gbpTerms?: string;
  repeat?: string;
  every?: string;
  on?: Weekday[];
  until?: string;
  count?: string;
}

function facebookCardFromFlag(value: string): Record<string, string> {
  const [link = '', title = '', ...description] = value.split('|');
  if (link.trim() === '') {
    throw new CliError(`--fb-card "${value}" has no link.`, {
      exitCode: ExitCode.USAGE,
      hint: 'Write --fb-card "<link>|<title>|<description>", title and description optional',
    });
  }
  return Object.fromEntries(
    Object.entries({ link: link.trim(), title: title.trim(), description: description.join('|').trim() }).filter(([, field]) => field !== '')
  );
}

function instagramUserTagFromFlag(value: string): Record<string, unknown> {
  const [username = '', position, ...rest] = value.split(':');
  if (position === undefined) return { username };
  const coordinates = position.split(',');
  const [x, y] = coordinates.map((coordinate) => (coordinate.trim() === '' ? Number.NaN : Number(coordinate)));
  if (rest.length > 0 || coordinates.length !== 2 || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new CliError(`--ig-user-tag "${value}" has no valid position.`, {
      exitCode: ExitCode.USAGE,
      hint: 'Write --ig-user-tag "<username>:<x>,<y>" with x and y from 0 to 1, or the username alone',
    });
  }
  return { username, x, y };
}

function threadMediaFromFlag(value: string): { platform: PlatformType; reply: number; reference: string } {
  const index = value.indexOf('=');
  const [platform = '', reply = '', ...rest] = index <= 0 ? [] : value.slice(0, index).split(':');
  const position = Number(reply);
  if (platform === '' || rest.length > 0 || !Number.isInteger(position) || position < 1) {
    throw new CliError(`--thread-media expects PLATFORM:N=path-or-url, got "${value}".`, {
      exitCode: ExitCode.USAGE,
      hint: 'N counts the --thread-reply flags of that platform from 1, as in --thread-media "X:2=./chart.png"',
    });
  }
  return { platform: normalizePlatformName(platform), reply: position, reference: value.slice(index + 1) };
}

function threadRepliesFromOptions(options: ContentOptions): PostInput['threadReplies'] {
  const threads: Partial<Record<PlatformType, ThreadReplyInput[]>> = {};

  for (const entry of options.threadReply) {
    const [platform, text] = parsePair(entry, '--thread-reply');
    const key = normalizePlatformName(platform);
    threads[key] = [...(threads[key] ?? []), { text, media: [] }];
  }

  for (const entry of options.threadMedia) {
    const { platform, reply, reference } = threadMediaFromFlag(entry);
    const target = threads[platform]?.[reply - 1];
    if (!target) {
      throw new CliError(`--thread-media ${platform}:${reply} has no matching reply.`, {
        exitCode: ExitCode.USAGE,
        hint: `Give at least ${reply} --thread-reply ${platform}=… flags; use ${platform}= for a reply with images only`,
      });
    }
    target.media.push(reference);
  }

  return Object.keys(threads).length > 0 ? threads : undefined;
}

function platformMediaFromOptions(options: ContentOptions): PostInput['platformMedia'] {
  const entries: NonNullable<PostInput['platformMedia']> = {};

  for (const entry of options.mediaFor) {
    const [platform, reference] = parsePair(entry, '--media-for');
    if (reference.trim() === '') {
      throw new CliError(`--media-for ${platform} has no file.`, {
        exitCode: ExitCode.USAGE,
        hint: 'Write --media-for "PLATFORM=path-or-url", one file per flag',
      });
    }
    const key = normalizePlatformName(platform);
    entries[key] = { ...entries[key], media: [...(entries[key]?.media ?? []), reference] };
  }

  for (const entry of options.altFor) {
    const [platform, text] = parsePair(entry, '--alt-for');
    const key = normalizePlatformName(platform);
    entries[key] = { ...entries[key], alt: [...(entries[key]?.alt ?? []), text] };
  }

  return Object.keys(entries).length > 0 ? entries : undefined;
}

function recurrenceFromOptions(options: ContentOptions): PostInput['recurrence'] {
  if (options.until !== undefined && options.count !== undefined) {
    throw new CliError('Pass --until or --count, not both.', { exitCode: ExitCode.USAGE });
  }

  const recurrence: NonNullable<PostInput['recurrence']> = {};

  if (options.repeat !== undefined) recurrence.frequency = normalizeFrequency(options.repeat);
  if (options.every !== undefined) {
    recurrence.interval = assertWholeNumberInRange(Number(options.every), '--every', 1, RECURRENCE_MAX_INTERVAL, ExitCode.USAGE);
  }
  if (options.on !== undefined && options.on.length > 0) recurrence.weekdays = options.on;
  if (options.until !== undefined) {
    recurrence.endsOn = assertCalendarDate(options.until, '--until', ExitCode.USAGE);
  }
  if (options.count !== undefined) {
    recurrence.maxOccurrences = assertWholeNumberInRange(
      Number(options.count),
      '--count',
      RECURRENCE_MIN_OCCURRENCES,
      RECURRENCE_MAX_OCCURRENCES,
      ExitCode.USAGE
    );
  }

  return Object.keys(recurrence).length > 0 ? recurrence : undefined;
}

async function inputFromOptions(options: ContentOptions): Promise<PostInput> {
  const input: PostInput = {};

  if (options.text !== undefined) {
    input.text = options.text === '-' ? (await readStdin()).trim() : options.text;
  }

  if (options.platform.length > 0) input.platforms = options.platform;

  const accounts = [...options.account, ...options.page];
  if (accounts.length > 0) input.accounts = accounts;

  if (options.type !== undefined) input.contentType = normalizeContentType(options.type);
  if (options.media.length > 0) input.media = options.media;
  if (options.alt.length > 0) input.alt = options.alt;
  if (options.thumbnail !== undefined) input.thumbnail = options.thumbnail;
  if (options.at !== undefined) input.at = options.at;
  if (options.timezone !== undefined) input.timezone = options.timezone;
  if (options.draft) input.draft = true;

  if (options.thumbnailMs !== undefined) {
    const ms = Number(options.thumbnailMs);
    if (!Number.isInteger(ms) || ms < 0) {
      throw new CliError('--thumbnail-ms must be a whole number of milliseconds.', {
        exitCode: ExitCode.USAGE,
      });
    }
    input.thumbnailMs = ms;
  }

  for (const entry of options.textFor) {
    const [platform, text] = parsePair(entry, '--text-for');
    input.platformTexts = {
      ...input.platformTexts,
      [normalizePlatformName(platform)]: text,
    };
  }

  const configs: PostInput['platformConfigs'] = { ...input.platformConfigs };

  const mergeConfig = (platform: PlatformType, values: Record<string, unknown>): void => {
    configs[platform] = { ...configs[platform], ...values } as Record<string, never>;
  };

  for (const entry of options.config) {
    const [platform, json] = parsePair(entry, '--config');
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch (error) {
      throw new CliError(`--config ${platform} is not valid JSON: ${(error as Error).message}`, {
        exitCode: ExitCode.USAGE,
        cause: error,
      });
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new CliError(`--config ${platform} must be a JSON object.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    mergeConfig(normalizePlatformName(platform), parsed as Record<string, unknown>);
  }

  if (options.tiktokPrivacy !== undefined) {
    const level = options.tiktokPrivacy.trim().toUpperCase();
    if (!(TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(level)) {
      throw new CliError(`Unknown TikTok privacy level "${options.tiktokPrivacy}". Expected one of: ${TIKTOK_PRIVACY_LEVELS.join(', ')}.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    mergeConfig('TIKTOK', { privacyLevel: level });
  }

  if (options.igType !== undefined) {
    const postType = options.igType.trim().toUpperCase();
    if (!(META_POST_TYPES as readonly string[]).includes(postType)) {
      throw new CliError(`Unknown Instagram post type "${options.igType}". Expected one of: ${META_POST_TYPES.join(', ')}.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    mergeConfig('INSTAGRAM', { postType });
  }

  if (options.igTrial !== undefined) {
    const trialGraduation = options.igTrial.trim().toUpperCase();
    if (!(INSTAGRAM_TRIAL_GRADUATIONS as readonly string[]).includes(trialGraduation)) {
      throw new CliError(`Unknown Instagram trial graduation "${options.igTrial}". Expected one of: ${INSTAGRAM_TRIAL_GRADUATIONS.join(', ')}.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    mergeConfig('INSTAGRAM', { trialGraduation });
  }

  if (options.ytTitle !== undefined) mergeConfig('YOUTUBE', { videoTitle: options.ytTitle });
  if (options.ytAiGenerated !== undefined) mergeConfig('YOUTUBE', { aiGenerated: options.ytAiGenerated });
  if (options.ytScheduleOnYoutube !== undefined) {
    mergeConfig('YOUTUBE', { scheduleOnYouTube: options.ytScheduleOnYoutube });
  }
  if (options.ytAudioLanguage !== undefined) {
    const language = options.ytAudioLanguage.trim();
    mergeConfig('YOUTUBE', { defaultAudioLanguage: language.toLowerCase() === 'none' ? null : language });
  }
  if (options.ytCaptionUrl !== undefined) {
    const url = options.ytCaptionUrl.trim();
    mergeConfig('YOUTUBE', url.toLowerCase() === 'none' ? { captionUrl: null, captionLanguage: null } : { captionUrl: url });
  }
  if (options.ytCaptionLanguage !== undefined) mergeConfig('YOUTUBE', { captionLanguage: options.ytCaptionLanguage });
  if (options.pinterestBoard !== undefined && options.pinterestBoardName !== undefined) {
    throw new CliError('Pass --pinterest-board or --pinterest-board-name, not both.', {
      exitCode: ExitCode.VALIDATION,
      hint: '--pinterest-board picks the board by id, --pinterest-board-name by its name',
    });
  }
  if (options.pinterestBoard !== undefined) {
    mergeConfig('PINTEREST', { boardId: options.pinterestBoard, boardName: undefined });
  }
  if (options.pinterestBoardName !== undefined) {
    mergeConfig('PINTEREST', { boardName: options.pinterestBoardName, boardId: undefined });
  }
  if (options.pinterestBoardSection !== undefined && options.pinterestBoardSectionName !== undefined) {
    throw new CliError('Pass --pinterest-board-section or --pinterest-board-section-name, not both.', {
      exitCode: ExitCode.VALIDATION,
      hint: '--pinterest-board-section picks the section by id, --pinterest-board-section-name by its name',
    });
  }
  if (options.pinterestBoardSection !== undefined) {
    mergeConfig('PINTEREST', { boardSectionId: options.pinterestBoardSection, boardSectionName: undefined });
  }
  if (options.pinterestBoardSectionName !== undefined) {
    mergeConfig('PINTEREST', { boardSectionName: options.pinterestBoardSectionName, boardSectionId: undefined });
  }
  if (options.documentTitle !== undefined) {
    mergeConfig('LINKEDIN', { documentTitle: options.documentTitle });
  }
  if (options.liReshare !== undefined) mergeConfig('LINKEDIN', { reshareOf: options.liReshare.trim() });
  if (options.liLink !== undefined) mergeConfig('LINKEDIN', { link: options.liLink });
  if (options.pinterestAiGenerated !== undefined) {
    mergeConfig('PINTEREST', { aiGenerated: options.pinterestAiGenerated });
  }
  if (options.pinterestAiGeneratedPerson !== undefined) {
    mergeConfig('PINTEREST', { aiGeneratedPerson: options.pinterestAiGeneratedPerson });
  }
  if (options.xQuote !== undefined) mergeConfig('TWITTER', { quoteOf: options.xQuote.trim() });
  if (options.xAiGenerated !== undefined) mergeConfig('TWITTER', { aiGenerated: options.xAiGenerated });
  if (options.threadsAiGenerated !== undefined) {
    mergeConfig('THREADS', { aiGenerated: options.threadsAiGenerated });
  }
  if (options.threadsTopic !== undefined) mergeConfig('THREADS', { topicTag: options.threadsTopic });
  if (options.tumblrTag.length > 0) mergeConfig('TUMBLR', { tags: options.tumblrTag });
  if (options.tumblrTitle !== undefined) mergeConfig('TUMBLR', { title: options.tumblrTitle });
  if (options.tumblrSourceUrl !== undefined) mergeConfig('TUMBLR', { sourceUrl: options.tumblrSourceUrl });
  if (options.redditTarget !== undefined) mergeConfig('REDDIT', { target: normalizeRedditPostTarget(options.redditTarget) });
  if (options.redditSubreddit !== undefined) mergeConfig('REDDIT', { subreddit: options.redditSubreddit });
  if (options.redditTitle !== undefined) mergeConfig('REDDIT', { title: options.redditTitle });
  if (options.redditFlair !== undefined) mergeConfig('REDDIT', { flairId: options.redditFlair });
  if (options.redditLink !== undefined) mergeConfig('REDDIT', { link: options.redditLink });
  if (options.redditNsfw !== undefined) mergeConfig('REDDIT', { nsfw: options.redditNsfw });
  if (options.snapchatType !== undefined) mergeConfig('SNAPCHAT', { postType: normalizeSnapchatPostType(options.snapchatType) });
  if (options.snapchatDuration !== undefined) {
    mergeConfig('SNAPCHAT', { storyDuration: normalizeSnapchatStoryDuration(options.snapchatDuration) });
  }
  if (options.wordpressTitle !== undefined) mergeConfig('WORDPRESS', { title: options.wordpressTitle });
  if (options.wordpressExcerpt !== undefined) mergeConfig('WORDPRESS', { excerpt: options.wordpressExcerpt });
  if (options.wordpressCategory.length > 0) mergeConfig('WORDPRESS', { categoryIds: options.wordpressCategory });
  if (options.wordpressTag.length > 0) mergeConfig('WORDPRESS', { tags: options.wordpressTag });
  if (options.wordpressStatus !== undefined) {
    mergeConfig('WORDPRESS', { status: normalizeWordPressStatus(options.wordpressStatus) });
  }

  if (options.igShareToStory !== undefined) mergeConfig('INSTAGRAM', { shareToStory: options.igShareToStory });
  if (options.igCollaborator.length > 0) mergeConfig('INSTAGRAM', { collaborators: options.igCollaborator });
  if (options.igUserTag.length > 0) {
    mergeConfig('INSTAGRAM', { userTags: options.igUserTag.map(instagramUserTagFromFlag) });
  }
  if (options.igAiGenerated !== undefined) mergeConfig('INSTAGRAM', { aiGenerated: options.igAiGenerated });

  const audioDetails = [options.igAudioTitle, options.igAudioArtist, options.igAudioVolume, options.igVideoVolume];
  if (options.igAudio === undefined && audioDetails.some((value) => value !== undefined)) {
    throw new CliError('--ig-audio-title, --ig-audio-artist and the volume flags need --ig-audio <audioId>.', {
      exitCode: ExitCode.USAGE,
      hint: 'Find an audio id with: adaptlypost accounts instagram-audio <id>',
    });
  }
  if (options.igAudio !== undefined) {
    const volume = (value: string | undefined, flag: string): number | undefined =>
      value === undefined ? undefined : assertWholeNumberInRange(Number(value), flag, 1, 100, ExitCode.USAGE);
    mergeConfig('INSTAGRAM', {
      audio: Object.fromEntries(
        Object.entries({
          audioId: options.igAudio,
          title: options.igAudioTitle,
          artist: options.igAudioArtist,
          audioVolume: volume(options.igAudioVolume, '--ig-audio-volume'),
          videoVolume: volume(options.igVideoVolume, '--ig-video-volume'),
        }).filter(([, value]) => value !== undefined)
      ),
    });
  }

  if (options.fbShareToStory !== undefined) mergeConfig('FACEBOOK', { shareToStory: options.fbShareToStory });
  if (options.fbAiGenerated !== undefined) mergeConfig('FACEBOOK', { aiGenerated: options.fbAiGenerated });
  if (options.fbTextBackground !== undefined) {
    mergeConfig('FACEBOOK', { textFormatPresetId: options.fbTextBackground });
  }
  if (options.fbLink !== undefined) mergeConfig('FACEBOOK', { link: options.fbLink });
  if (options.fbLayout !== undefined) {
    const imageLayout = options.fbLayout.trim().toUpperCase();
    if (!(FACEBOOK_IMAGE_LAYOUTS as readonly string[]).includes(imageLayout)) {
      throw new CliError(`Unknown Facebook layout "${options.fbLayout}". Expected grid or carousel.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    if (imageLayout === 'GRID' && options.fbCard.length > 0) {
      throw new CliError('--fb-card makes a carousel, so it cannot go with --fb-layout grid.', {
        exitCode: ExitCode.USAGE,
        hint: 'Drop --fb-layout, or drop the cards for a photo grid',
      });
    }
    mergeConfig('FACEBOOK', { imageLayout });
  }
  if (options.fbCard.length > 0) {
    mergeConfig('FACEBOOK', { carouselCards: options.fbCard.map(facebookCardFromFlag) });
  }

  const googleBusiness = Object.fromEntries(
    Object.entries({
      topicType: options.gbpTopic,
      callToActionType: options.gbpCta,
      callToActionUrl: options.gbpCtaUrl,
      eventTitle: options.gbpEventTitle,
      eventStart: options.gbpEventStart,
      eventEnd: options.gbpEventEnd,
      offerCouponCode: options.gbpCoupon,
      offerRedeemUrl: options.gbpRedeemUrl,
      offerTerms: options.gbpTerms,
    }).filter(([, value]) => value !== undefined)
  );
  if (Object.keys(googleBusiness).length > 0) mergeConfig('GOOGLE_BUSINESS', googleBusiness);

  if (Object.keys(configs).length > 0) input.platformConfigs = configs;

  if (options.xKeepLinks !== undefined) input.twitterKeepLinks = options.xKeepLinks;
  if (options.label.length > 0) input.labels = options.label;
  if (options.queue !== undefined) input.queueId = options.queue.trim();
  if (options.queuePosition !== undefined) input.queuePosition = normalizeQueuePosition(options.queuePosition);
  if (options.publishManually.length > 0) input.publishManually = options.publishManually;

  for (const entry of options.firstComment) {
    const [platform, text] = parsePair(entry, '--first-comment');
    setFirstComment(input, normalizePlatformName(platform), text);
  }

  for (const entry of options.firstCommentDelay) {
    const [platform, raw] = parsePair(entry, '--first-comment-delay');
    const minutes = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(minutes) || minutes < 0) {
      throw new CliError(`--first-comment-delay ${platform} must be a whole number of minutes.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    setFirstCommentDelay(input, normalizePlatformName(platform), minutes);
  }

  for (const entry of options.firstCommentMedia) {
    const [platform, reference] = parsePair(entry, '--first-comment-media');
    if (reference.trim() === '') {
      throw new CliError(`--first-comment-media ${platform} has no image.`, {
        exitCode: ExitCode.USAGE,
        hint: 'Write --first-comment-media "PLATFORM=path-or-url", one image per flag',
      });
    }
    const key = normalizePlatformName(platform);
    setFirstCommentMedia(input, key, [...(input.firstCommentMedia?.[key] ?? []), reference]);
  }

  for (const [platform, replies] of Object.entries(threadRepliesFromOptions(options) ?? {})) {
    setThreadReplies(input, platform as PlatformType, replies ?? []);
  }

  for (const entry of options.thumbnailFor) {
    const [platform, thumbnailUrl] = parsePair(entry, '--thumbnail-for');
    setPlatformThumbnail(input, normalizePlatformName(platform), { thumbnailUrl });
  }

  for (const entry of options.thumbnailMsFor) {
    const [platform, raw] = parsePair(entry, '--thumbnail-ms-for');
    const ms = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(ms) || ms < 0) {
      throw new CliError(`--thumbnail-ms-for ${platform} must be a whole number of milliseconds.`, {
        exitCode: ExitCode.USAGE,
      });
    }
    setPlatformThumbnail(input, normalizePlatformName(platform), { thumbnailTimestampMs: ms });
  }

  for (const [platform, media] of Object.entries(platformMediaFromOptions(options) ?? {})) {
    setPlatformMedia(input, platform as PlatformType, media ?? {});
  }

  for (const entry of options.aspectRatio) {
    const [platform, ratio] = parsePair(entry, '--aspect-ratio');
    setPlatformAspectRatio(input, normalizePlatformName(platform), { aspectRatio: normalizeAspectRatio(ratio) });
  }

  for (const entry of options.fit) {
    const [platform, fit] = parsePair(entry, '--fit');
    setPlatformAspectRatio(input, normalizePlatformName(platform), { fit: normalizeAspectRatioFit(fit) });
  }

  const recurrence = recurrenceFromOptions(options);
  if (recurrence) input.recurrence = recurrence;

  return input;
}

async function resolveInput(options: ContentOptions, applyDefaultPlatforms = true): Promise<PostInput> {
  const fromFile = options.file === undefined ? {} : parsePostInput(await readSource(options.file));
  const fromFlags = await inputFromOptions(options);
  const merged = mergePostInput(fromFile, fromFlags);

  if (applyDefaultPlatforms && (merged.platforms === undefined || merged.platforms.length === 0)) {
    const fallback = profileDefaults().defaultPlatforms;
    if (fallback && fallback.length > 0) {
      merged.platforms = fallback.map(normalizePlatformName);
    }
  }

  for (const [platform, config] of Object.entries(merged.platformConfigs ?? {})) {
    assertConfigKeys(platform as PlatformType, config);
  }

  merged.timezone = resolveTimezone(merged.timezone);

  if (merged.at !== undefined) {
    merged.at = toIso(parseWhen(merged.at, { timezone: merged.timezone }));
  }

  return merged;
}

interface PinterestBoardChoice {
  connectionId: string;
  boardName: string;
  boardId: string;
  resolvedName: string;
}

async function resolvePinterestBoardNames(configs: readonly PinterestPostConfig[], quiet: boolean): Promise<PinterestBoardChoice[]> {
  if (!configs.some((config) => config.boardName !== undefined)) return [];

  const progress = quiet || isMachine() ? null : spinner('Looking up Pinterest boards…');
  const boardsByAccount = new Map<string, Promise<PinterestBoard[]>>();
  const choices: PinterestBoardChoice[] = [];

  try {
    for (const { connectionId, boardId, boardName } of configs) {
      if (boardName === undefined) continue;
      if (boardId !== undefined) {
        throw new CliError('Pass boardId or boardName for a Pinterest account, not both.', {
          exitCode: ExitCode.VALIDATION,
        });
      }
      if (choices.some((choice) => choice.connectionId === connectionId && choice.boardName === boardName)) continue;

      let boards = boardsByAccount.get(connectionId);
      if (!boards) {
        boards = listPinterestBoards(connectionId).then((response) => response.boards);
        boardsByAccount.set(connectionId, boards);
      }
      const board = pickPinterestBoard(await boards, boardName, connectionId);
      choices.push({ connectionId, boardName, boardId: board.id, resolvedName: board.name });
    }
  } finally {
    progress?.stop();
  }

  return choices;
}

const pinterestConfigsOf = (targets: { pinterestConfigs?: PinterestPostConfig[] }): PinterestPostConfig[] => targets.pinterestConfigs ?? [];

const dryRunMeta = (choices: PinterestBoardChoice[]): Record<string, unknown> =>
  choices.length > 0 ? { dryRun: true, pinterestBoards: choices } : { dryRun: true };

async function withProgress<T>(label: string, quiet: boolean, work: () => Promise<T>): Promise<T> {
  const progress = quiet || isMachine() ? null : spinner(label);
  try {
    return await work();
  } finally {
    progress?.stop();
  }
}

function statusMark(status: PostAccountStatus): string {
  if (status === 'BLOCKED') return red('✗');
  return status === 'WARNING' ? yellow('⚠') : green('✓');
}

const issueLine = (issue: PostIssue, prefix = ''): string =>
  `    ${issue.severity === 'ERROR' ? red('•') : yellow('•')} ${prefix}${issue.message} ${dim(`[${issue.code}]`)}`;

const errorCount = (report: PostValidationReport): number =>
  [...report.issues, ...report.accounts.flatMap((account) => account.issues)].filter((issue) => issue.severity === 'ERROR').length;

const APPROVAL_NOTE = 'Waiting for an Admin or Editor to approve it in AdaptlyPost. It is not scheduled or published yet.';

const BULK_APPROVAL_NOTE = 'Waiting for an Admin or Editor to approve them in AdaptlyPost. They are not scheduled or published yet.';

const awaitsApproval = (response: object): boolean => 'awaitingApproval' in response && response.awaitingApproval === true;

// The bulk rows carry no awaitingApproval flag; only a post sent for approval comes back with a time but not scheduled
const waitsForApproval = (result: BulkPostResult): boolean => result.success && !result.isScheduled && result.scheduledAt !== undefined;

function outcomeLabel(report: PostValidationReport, timezone?: string): string {
  if (report.outcome === 'DRAFT') return 'saved as a draft';
  if (report.outcome === 'SCHEDULED' && report.scheduledAt) {
    return `scheduled for ${formatAbsolute(new Date(report.scheduledAt), { timezone })}`;
  }
  return 'published now';
}

function printValidationReport(report: PostValidationReport, timezone?: string): void {
  if (report.valid) {
    success(`Would be ${outcomeLabel(report, timezone)}`);
  } else {
    const errors = errorCount(report);
    failure(`Would be refused: ${errors} problem${errors === 1 ? '' : 's'}`);
  }

  for (const account of report.accounts) {
    print(`  ${statusMark(account.status)} ${account.platform}  ${account.accountName ?? formatId(account.connectionId)}`);
    printLines(account.issues.map((issue) => issueLine(issue)));
  }
  if (report.issues.length > 0) {
    print('  Post');
    printLines(report.issues.map((issue) => issueLine(issue)));
  }
  for (const gap of report.notChecked) {
    hint(`not checked: ${gap.message}`);
  }
}

function reportValidation(command: string, report: PostValidationReport, timezone?: string): void {
  if (isMachine()) {
    printResult(command, report, { dryRun: true });
  } else {
    printValidationReport(report, timezone);
  }
  if (!report.valid) process.exitCode = ExitCode.VALIDATION;
}

interface BulkRowValidation {
  line: number;
  report: PostValidationReport;
}

function reportBulkValidation(rows: BulkRowValidation[]): void {
  const invalid = rows.filter((row) => !row.report.valid).length;

  if (isMachine()) {
    printResult('post.bulk', rows, {
      dryRun: true,
      total: rows.length,
      valid: rows.length - invalid,
      invalid,
    });
  } else {
    for (const { line, report } of rows) {
      const lines = [
        ...report.accounts.flatMap((account) =>
          account.issues.map((issue) => issueLine(issue, `${account.platform} ${account.accountName ?? formatId(account.connectionId)}: `))
        ),
        ...report.issues.map((issue) => issueLine(issue)),
      ];
      if (lines.length === 0) continue;
      print(`${report.valid ? yellow('⚠') : red('✗')} row ${line}`);
      printLines(lines);
    }
    print('');
    print(`${rows.length - invalid} of ${rows.length} posts would go through`);
  }

  if (invalid > 0) process.exitCode = ExitCode.VALIDATION;
}

function printPinterestBoardChoices(choices: PinterestBoardChoice[]): void {
  for (const choice of choices) {
    hint(`Pinterest board on ${choice.connectionId}: ${choice.resolvedName} (${choice.boardId})`);
  }
}

async function resolveMedia(input: PostInput, quiet: boolean): Promise<string[]> {
  const references = input.media ?? [];
  if (references.length === 0) return [];

  const progress = quiet || isMachine() ? null : spinner(`Uploading ${references.length} file(s)…`);
  try {
    const urls = await uploadLocalMedia(references);
    return references.map((reference) => {
      const url = urls.get(reference);
      if (!url) {
        throw new CliError(`No upload URL came back for ${reference}.`, {
          exitCode: ExitCode.GENERIC,
        });
      }
      return url;
    });
  } finally {
    progress?.stop();
  }
}

async function uploadExtrasMedia(
  body: { firstComments?: PlatformFirstComment[]; threadReplies?: PlatformThreadReplies[]; platformMedia?: PlatformMedia[] },
  quiet: boolean
): Promise<void> {
  const references = [
    ...new Set([
      ...firstCommentMediaReferences(body.firstComments),
      ...threadReplyMediaReferences(body.threadReplies),
      ...platformMediaReferences(body.platformMedia),
    ]),
  ].filter((reference) => !isRemoteMedia(reference));
  if (references.length === 0) return;

  const urls = await withProgress(`Uploading ${references.length} file(s)…`, quiet, () => uploadLocalMedia(references));
  if (body.firstComments) body.firstComments = withFirstCommentMediaUrls(body.firstComments, urls);
  if (body.threadReplies) body.threadReplies = withThreadReplyMediaUrls(body.threadReplies, urls);
  if (body.platformMedia) body.platformMedia = withPlatformMediaUrls(body.platformMedia, urls);
}

interface ListOptions extends GlobalOptions {
  limit?: string;
  offset?: string;
  all?: boolean;
  status: string[];
  platform: PlatformType[];
  label: string[];
  from?: string;
  to?: string;
  sort: string;
}

async function runList(options: ListOptions): Promise<void> {
  const statuses = options.status.map((value) => {
    const status = value.trim().toUpperCase() as PostStatus;
    if (!(POST_STATUSES as readonly string[]).includes(status)) {
      throw new CliError(`Unknown status "${value}". Expected one of: ${POST_STATUSES.join(', ')}.`, { exitCode: ExitCode.USAGE });
    }
    return status;
  });

  const sortOrder = options.sort.trim().toUpperCase();
  if (sortOrder !== 'NEWEST' && sortOrder !== 'OLDEST') {
    throw new CliError(`--sort must be NEWEST or OLDEST, got "${options.sort}".`, {
      exitCode: ExitCode.USAGE,
    });
  }

  const timezone = resolveTimezone(options.timezone);
  const limit = options.limit === undefined ? 20 : validateLimit(options.limit, 1, 100);
  const offset = validateOffset(options.offset);

  const query = {
    statuses: statuses.length > 0 ? statuses : undefined,
    platforms: options.platform.length > 0 ? options.platform : undefined,
    labelIds: options.label.length > 0 ? options.label : undefined,
    startDate: options.from === undefined ? undefined : toIso(parseWhen(options.from, { timezone })),
    endDate: options.to === undefined ? undefined : toIso(parseWhen(options.to, { timezone })),
    sortOrder,
  } as const;

  let posts: SocialPost[];
  let total: number | undefined;
  let hasMore = false;

  if (options.all) {
    const paged = await paginateAll<SocialPost>({
      pageSize: 100,
      offset,
      quiet: Boolean(options.quiet) || isQuiet(),
      fetchPage: async (page) => {
        const response = await listPosts({ ...query, limit: page.limit, offset: page.offset });
        return { items: response.posts, total: response.total, hasMore: response.hasMore };
      },
    });
    posts = paged.items;
    total = paged.total;
  } else {
    const response = await listPosts({ ...query, limit, offset });
    posts = response.posts;
    total = response.total;
    hasMore = response.hasMore;
  }

  if (isMachine()) {
    printResult('post.list', posts, {
      total,
      limit: options.all ? undefined : limit,
      offset: options.all ? undefined : offset,
      hasMore,
    });
    printFieldHints(posts);
    return;
  }

  if (posts.length === 0) {
    print('No posts match those filters.');
    return;
  }

  printTable(posts, [
    { header: 'ID', value: (post) => formatId(post.id) },
    { header: 'WHEN', value: (post) => whenCell(post, post.timezone || timezone) },
    { header: 'STATUS', value: (post) => post.status },
    { header: 'PLATFORMS', value: (post) => platformsOf(post).join(', ') || '—' },
    ...(posts.some((post) => post.labels.length > 0) ? [{ header: 'LABELS', value: labelNames }] : []),
    { header: 'TEXT', value: (post) => oneLine(post.text) },
  ]);

  print('');
  print(`${posts.length} of ${total ?? posts.length}`);

  if (hasMore) print(`next: --offset ${offset + posts.length}`);
}

const labelNames = (post: SocialPost): string => post.labels.map((label) => label.name).join(', ') || '—';

async function runView(id: string, options: GlobalOptions): Promise<void> {
  const post = await getPost(id);

  if (isMachine()) {
    printResult('post.view', post);
    return;
  }

  const timezone = post.timezone || resolveTimezone(options.timezone);

  print(post.id);
  printKeyValues([
    ['status', post.status],
    ['type', post.contentType],
    [
      'when',
      post.scheduledAt
        ? `${formatAbsolute(new Date(post.scheduledAt), { timezone })} (${formatRelative(new Date(post.scheduledAt))})`
        : 'not scheduled',
    ],
    ['text', oneLine(post.text)],
    ...(post.labels.length > 0 ? [['labels', labelNames(post)] as [string, string]] : []),
    ...(post.recurringPostId ? [['recurring', formatId(post.recurringPostId)] as [string, string]] : []),
  ]);

  const targets = post.platforms ?? [];
  if (targets.length === 0) return;

  print('');
  printTable(targets, [
    { header: 'PLATFORM', value: platformLabel },
    { header: 'ACCOUNT', value: (target) => target.accountName ?? target.connectionId ?? target.pageId ?? '—' },
    { header: 'STATUS', value: (target) => target.status },
    { header: 'CHARS', value: (target) => (target.text ?? post.text ?? '').length, align: 'right' },
    { header: 'POST ID', value: (target) => target.platformPostId ?? '—' },
    ...(targets.some((target) => target.firstCommentStatus) ? [{ header: 'FIRST COMMENT', value: firstCommentCell }] : []),
    ...(targets.some((target) => target.threadStatus) ? [{ header: 'THREAD', value: threadCell }] : []),
    ...(targets.some((target) => target.mediaOverrideUrls?.length) ? [{ header: 'MEDIA', value: mediaCell }] : []),
    ...(targets.some((target) => target.editableFields.length > 0) ? [{ header: 'EDITABLE', value: editableCell }] : []),
    { header: 'ERROR', value: (target) => target.errorMessage ?? '—' },
  ]);
}

const editableCell = (target: { editableFields: readonly string[] }): string => target.editableFields.join(', ') || '—';

const platformLabel = (target: SocialPostPlatform): string => {
  const postType = target.platform === 'INSTAGRAM' ? target.instagramPostType : target.facebookPostType;
  return (target.platform === 'INSTAGRAM' || target.platform === 'FACEBOOK') && postType === 'STORY' ? `${target.platform} story` : target.platform;
};

const firstCommentCell = (target: SocialPostPlatform): string => {
  if (!target.firstCommentStatus) return '—';
  if (target.firstCommentStatus === 'FAILED' && target.firstCommentError) {
    return `FAILED: ${target.firstCommentError}`;
  }
  if (target.firstCommentStatus === 'PENDING' && target.firstCommentDueAt) {
    return `PENDING, due ${formatRelative(new Date(target.firstCommentDueAt))}`;
  }
  if (target.firstCommentStatus === 'PENDING' && target.firstCommentDelayMinutes) {
    return `PENDING, ${plural(target.firstCommentDelayMinutes, 'minute')} after the post`;
  }
  return target.firstCommentStatus;
};

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const threadCell = (target: SocialPostPlatform): string => {
  if (!target.threadStatus) return '—';
  const total = target.threadReplies?.length ?? 0;
  const sent = target.threadReplyIds?.length ?? 0;
  const images = (target.threadReplyMediaUrls ?? []).reduce((count, urls) => count + urls.length, 0);
  const summary = [
    target.threadStatus,
    `${sent}/${total} ${total === 1 ? 'reply' : 'replies'} sent`,
    ...(images > 0 ? [plural(images, 'image')] : []),
  ].join(' · ');
  return target.threadStatus === 'FAILED' && target.threadError ? `${summary}: ${target.threadError}` : summary;
};

const mediaCell = (target: SocialPostPlatform): string => {
  const count = target.mediaOverrideUrls?.length ?? 0;
  return count > 0 ? `own, ${plural(count, 'file')}` : 'post';
};

interface CreateOptions extends ContentOptions, GlobalOptions {
  watch?: boolean;
  dryRun?: boolean;
  printBody?: boolean;
  timeout: string;
}

async function runCreate(options: CreateOptions): Promise<void> {
  const quiet = Boolean(options.quiet) || isQuiet();
  const input = await resolveInput(options);
  const accounts = (input.accounts ?? []).length > 0 ? await loadAccounts(quiet) : [];
  const mediaUrls = options.printBody ? (input.media ?? []) : await resolveMedia(input, quiet);

  const body = buildPostBody(input, { accounts, mediaUrls });

  if (!options.printBody) await uploadExtrasMedia(body, quiet);

  if (options.printBody) {
    const boards = await resolvePinterestBoardNames(pinterestConfigsOf(body), quiet);
    if (isMachine()) {
      printResult('post.create', body, dryRunMeta(boards));
      return;
    }
    print(JSON.stringify(body, null, 2));
    printPinterestBoardChoices(boards);
    const local = [
      ...mediaUrls,
      ...firstCommentMediaReferences(body.firstComments),
      ...threadReplyMediaReferences(body.threadReplies),
      ...platformMediaReferences(body.platformMedia),
    ].filter((url) => !isRemoteMedia(url));
    hint(local.length > 0 ? `nothing was sent; ${local.length} local file(s) would be uploaded first` : 'nothing was sent');
    return;
  }

  if (options.dryRun) {
    const report = await withProgress('Checking the post…', quiet, () => validatePost(body));
    reportValidation('post.create', report, body.timezone);
    return;
  }

  const created = await createPost(body);
  const awaiting = awaitsApproval(created);

  if (isMachine()) {
    printResult('post.create', created);
  } else {
    success(`Post created  ${formatId(created.postId)}`);
    const entries: [string, string][] = [];

    if (body.saveAsDraft || awaiting) {
      entries.push(['status', awaiting ? 'DRAFT, waiting for approval' : 'DRAFT']);
      if (created.scheduledAt) {
        const date = new Date(created.scheduledAt);
        entries.push(['planned', `${formatAbsolute(date, { timezone: body.timezone })} (${formatRelative(date)})`]);
      }
    } else if (created.scheduledAt) {
      const date = new Date(created.scheduledAt);
      entries.push(['scheduled', `${formatAbsolute(date, { timezone: body.timezone })} (${formatRelative(date)})`]);
    } else {
      entries.push(['publishing', 'now']);
    }

    if (created.recurringPostId && body.recurrence) {
      entries.push(['repeats', describeRecurrence(body.recurrence)]);
      entries.push(['recurring', formatId(created.recurringPostId)]);
    }

    if (body.queueId !== undefined) entries.push(['queue', body.queueId]);

    if (created.queuedPlatforms.length > 0) {
      entries.push(['queued', created.queuedPlatforms.join(', ')]);
    }

    for (const skipped of created.skippedPlatforms ?? []) {
      entries.push(['skipped', `${skipped.platform}  ${skipped.reason}`]);
    }

    if (!awaiting) entries.push(['watch', `adaptlypost post watch ${created.postId}`]);
    printKeyValues(entries);
    if (awaiting) warn(APPROVAL_NOTE);
  }

  if (options.watch && !awaiting) {
    await runWatch(created.postId, { timeout: options.timeout, timezone: options.timezone });
  }
}

interface UpdateOptions extends ContentOptions, GlobalOptions {
  dryRun?: boolean;
  printBody?: boolean;
  clearThreads?: boolean;
  clearPlatformMedia?: boolean;
  clearLabels?: boolean;
}

type ConfigEntry = Record<string, unknown>;

const definedOnly = (entry: ConfigEntry): ConfigEntry =>
  Object.fromEntries(
    Object.entries(entry).filter(([, value]) => value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0))
  );

function storedConfig(target: SocialPostPlatform): ConfigEntry | undefined {
  switch (target.platform) {
    case 'FACEBOOK':
      return definedOnly({
        postType: target.facebookPostType,
        videoTitle: target.facebookVideoTitle,
        textFormatPresetId: target.facebookTextFormatPresetId,
        imageLayout: target.facebookImageLayout,
        carouselCards: target.facebookImageLayout === 'CAROUSEL' ? target.facebookCarouselCards?.map((card) => definedOnly({ ...card })) : undefined,
        aiGenerated: target.facebookAiGenerated,
        link: target.facebookLink,
      });
    case 'INSTAGRAM':
      return definedOnly({
        postType: target.instagramPostType,
        trialGraduation: target.instagramTrialGraduation,
        collaborators: target.instagramCollaborators,
        userTags: target.instagramUserTags,
        aiGenerated: target.instagramAiGenerated,
        audio:
          target.instagramAudioId === undefined
            ? undefined
            : definedOnly({
                audioId: target.instagramAudioId,
                title: target.instagramAudioTitle,
                artist: target.instagramAudioArtist,
                audioVolume: target.instagramAudioVolume,
                videoVolume: target.instagramVideoVolume,
              }),
      });
    case 'TIKTOK':
      return target.tiktokPrivacyLevel === undefined
        ? undefined
        : definedOnly({
            privacyLevel: target.tiktokPrivacyLevel,
            title: target.tiktokTitle,
            caption: target.tiktokCaption,
            allowComments: target.tiktokAllowComments,
            allowDuet: target.tiktokAllowDuet,
            allowStitch: target.tiktokAllowStitch,
            sendAsDraft: target.tiktokSendAsDraft,
            aiGenerated: target.tiktokAiGenerated,
            brandedContent: target.tiktokBrandedContent,
            brandedContentOwnBrand: target.tiktokBrandedOwnBrand,
            autoAddMusic: target.tiktokAutoAddMusic,
          });
    case 'PINTEREST':
      return definedOnly({
        boardId: target.pinterestBoardId,
        boardSectionId: target.pinterestBoardSectionId,
        title: target.pinterestTitle,
        link: target.pinterestLink,
        aiGenerated: target.pinterestAiGenerated,
        aiGeneratedPerson: target.pinterestAiGeneratedPerson,
      });
    case 'YOUTUBE':
      return definedOnly({
        postType: target.youtubePostType,
        videoTitle: target.youtubeVideoTitle,
        tags: target.youtubeTags,
        privacyStatus: target.youtubePrivacyStatus,
        license: target.youtubeLicense,
        notifySubscribers: target.youtubeNotifySubscribers,
        allowEmbedding: target.youtubeAllowEmbedding,
        madeForKids: target.youtubeMadeForKids,
        aiGenerated: target.youtubeAiGenerated,
        categoryId: target.youtubeCategoryId,
        playlistId: target.youtubePlaylistId,
        defaultAudioLanguage: target.youtubeDefaultAudioLanguage,
        captionUrl: target.youtubeCaptionUrl,
        captionLanguage: target.youtubeCaptionLanguage,
        scheduleOnYouTube: target.youtubeScheduleOnYouTube,
      });
    case 'LINKEDIN':
      return definedOnly({
        documentTitle: target.linkedinDocumentTitle,
        reshareOf: target.linkedinReshareOf,
        link: target.linkedinLink,
      });
    case 'TWITTER':
      return definedOnly({ quoteOf: target.twitterQuoteOf, aiGenerated: target.twitterAiGenerated });
    case 'THREADS':
      return definedOnly({ aiGenerated: target.threadsAiGenerated, topicTag: target.threadsTopicTag });
    case 'TUMBLR':
      return definedOnly({ tags: target.tumblrTags, title: target.tumblrTitle, sourceUrl: target.tumblrSourceUrl });
    case 'REDDIT':
      return definedOnly({
        target: target.redditTarget,
        subreddit: target.redditSubreddit,
        title: target.redditTitle,
        flairId: target.redditFlairId,
        link: target.redditLink,
        nsfw: target.redditNsfw,
      });
    case 'SNAPCHAT':
      return definedOnly({ postType: target.snapchatPostType, storyDuration: target.snapchatStoryDuration });
    case 'WORDPRESS':
      return definedOnly({
        title: target.wordpressTitle,
        excerpt: target.wordpressExcerpt,
        categoryIds: target.wordpressCategoryIds,
        tags: target.wordpressTags,
        status: target.wordpressStatus,
      });
    case 'GOOGLE_BUSINESS':
      return target.googleBusinessTopicType === undefined
        ? undefined
        : definedOnly({
            topicType: target.googleBusinessTopicType,
            callToActionType: target.googleBusinessCallToActionType,
            callToActionUrl: target.googleBusinessCallToActionUrl,
            eventTitle: target.googleBusinessEventTitle,
            eventStart: target.googleBusinessEventStart,
            eventEnd: target.googleBusinessEventEnd,
            offerCouponCode: target.googleBusinessOfferCouponCode,
            offerRedeemUrl: target.googleBusinessOfferRedeemUrl,
            offerTerms: target.googleBusinessOfferTerms,
          });
    default:
      return undefined;
  }
}

/** Rebuilds the targets of a stored post, because the API only applies alt text when targets are resent. */
export function targetsFromPost(post: SocialPost): {
  platforms: PlatformType[];
  targets: PostTargets;
  platformTexts: PlatformText[];
} {
  const targets: Record<string, unknown[]> = {};
  const platformTexts = new Map<PlatformType, string>();

  const push = (field: string, value: unknown): void => {
    targets[field] = [...(targets[field] ?? []), value];
  };

  const groups = new Map<string, SocialPostPlatform[]>();
  for (const target of post.platforms ?? []) {
    const id = target.platform === 'FACEBOOK' ? target.pageId : target.connectionId;
    if (id === undefined) continue;
    const key = `${target.platform}:${id}`;
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }

  for (const entries of groups.values()) {
    const isStory = (target: SocialPostPlatform): boolean =>
      (target.platform === 'INSTAGRAM' ? target.instagramPostType : target.facebookPostType) === 'STORY';
    const primary = entries.find((target) => !isStory(target)) ?? entries[0];
    if (!primary) continue;
    const id = (primary.platform === 'FACEBOOK' ? primary.pageId : primary.connectionId) as string;
    push(CONNECTION_FIELD[primary.platform], id);
    if (primary.publishManually && primary.platform !== 'MANUAL') push('publishManuallyAccountIds', id);

    const field = CONFIG_FIELD[primary.platform];
    const config = storedConfig(primary);
    if (config && !isStory(primary) && entries.some(isStory)) config.shareToStory = true;
    if (field && config && Object.keys(config).length > 0) {
      push(field, primary.platform === 'FACEBOOK' ? { pageId: id, ...config } : { connectionId: id, ...config });
    }

    if (primary.text && !platformTexts.has(primary.platform)) platformTexts.set(primary.platform, primary.text);
  }

  const platforms = [...new Set((post.platforms ?? []).map((target) => target.platform))].filter(
    (platform) => (targets[CONNECTION_FIELD[platform]] ?? []).length > 0
  );

  return {
    platforms,
    targets: targets as PostTargets,
    platformTexts: [...platformTexts].map(([platform, text]) => ({ platform, text })),
  };
}

function storedAccountRouting(post: SocialPost, platforms: readonly PlatformType[]): TargetRouting {
  const connectionsByPlatform = new Map<PlatformType, string[]>();
  for (const target of post.platforms ?? []) {
    const id = target.platform === 'FACEBOOK' ? target.pageId : target.connectionId;
    if (!id) continue;
    const known = connectionsByPlatform.get(target.platform) ?? [];
    if (!known.includes(id)) known.push(id);
    connectionsByPlatform.set(target.platform, known);
  }

  for (const platform of platforms) {
    if (!connectionsByPlatform.has(platform)) {
      throw new CliError(`This post has no ${platform} account to change the settings of.`, {
        exitCode: ExitCode.VALIDATION,
        hint: `Add one with --platform ${platform} --account <id>, resending the post's other targets too`,
      });
    }
  }

  return { targets: {}, platforms: [...connectionsByPlatform.keys()], connectionsByPlatform };
}

async function runUpdate(id: string, options: UpdateOptions): Promise<void> {
  const quiet = Boolean(options.quiet) || isQuiet();
  const targetsChanged = options.platform.length > 0 || options.account.length > 0 || options.page.length > 0;

  if (options.media.length > 0 && options.platform.length === 0) {
    throw new CliError('--media only takes effect together with --platform.', {
      exitCode: ExitCode.USAGE,
      hint: 'Resend the whole target set: --platform TWITTER --account tw_… --media hero.jpg',
    });
  }

  if (options.publishManually.length > 0 && options.platform.length === 0) {
    throw new CliError('--publish-manually only takes effect together with --platform.', {
      exitCode: ExitCode.USAGE,
      hint: 'Resend the whole target set: --platform LINKEDIN --account li_… --publish-manually li_…',
    });
  }

  if (options.platform.length > 0) {
    const proceed = await promptConfirm(
      '--platform replaces every target on this post. Accounts and configs you do not resend are dropped. Proceed?',
      { assumeYes: Boolean(options.yes) }
    );
    if (!proceed) {
      throw new CliError('Cancelled.', { exitCode: ExitCode.CANCELLED });
    }
  }

  const input = await resolveInput({ ...options, draft: false }, false);

  if (input.recurrence) {
    throw new CliError('A post can only be made recurring when it is created.', {
      exitCode: ExitCode.USAGE,
      hint: 'Drop the repeat keys from the file. Manage a series with: adaptlypost recurring',
    });
  }

  if (input.queueId !== undefined || input.queuePosition !== undefined) {
    throw new CliError('A post joins a queue when it is created or published, not on update.', {
      exitCode: ExitCode.USAGE,
      hint: 'Drop the queue keys from the file, or queue a draft with: adaptlypost post publish <id> --queue <queueId>',
    });
  }

  if (options.clearThreads) {
    if (Object.keys(input.threadReplies ?? {}).length > 0) {
      throw new CliError('Pass --clear-threads or the thread replies to keep, not both.', {
        exitCode: ExitCode.USAGE,
        hint: 'The replies you pass replace every stored thread, so --clear-threads is only needed to remove them all',
      });
    }
    input.threadReplies = {};
  }

  if (options.clearPlatformMedia) {
    if (Object.keys(input.platformMedia ?? {}).length > 0) {
      throw new CliError('Pass --clear-platform-media or the per-platform media to keep, not both.', {
        exitCode: ExitCode.USAGE,
        hint: 'The per-platform media you pass replaces every stored override, so --clear-platform-media is only needed to remove them all',
      });
    }
    input.platformMedia = {};
  }

  if (options.clearLabels) {
    if ((input.labels ?? []).length > 0) {
      throw new CliError('Pass --clear-labels or the labels to keep, not both.', {
        exitCode: ExitCode.USAGE,
        hint: 'The labels you pass replace every stored label, so --clear-labels is only needed to remove them all',
      });
    }
    input.labels = [];
  }

  const accounts = (input.accounts ?? []).length > 0 ? await loadAccounts(quiet) : [];
  const mediaUrls = options.media.length > 0 ? await resolveMedia(input, quiet) : [];

  const storedConfigPlatforms = targetsChanged ? [] : (Object.keys(input.platformConfigs ?? {}) as PlatformType[]);
  const full = buildPostBody(storedConfigPlatforms.length > 0 ? { ...input, platformConfigs: {} } : input, {
    accounts,
    mediaUrls,
    requireTargets: false,
    requireContent: false,
  });

  const body: UpdatePostRequest = {};

  if (options.text !== undefined || options.file !== undefined) body.text = full.text;
  if (input.platformTexts !== undefined) body.platformTexts = full.platformTexts;
  if (options.type !== undefined || mediaUrls.length > 0) body.contentType = full.contentType;
  if (options.timezone !== undefined) body.timezone = full.timezone;
  if (input.at !== undefined) body.scheduledAt = full.scheduledAt;
  if (options.thumbnail !== undefined) body.thumbnailUrl = full.thumbnailUrl;
  if (options.thumbnailMs !== undefined) body.thumbnailTimestampMs = full.thumbnailTimestampMs;
  if (input.twitterKeepLinks !== undefined) body.twitterKeepLinks = input.twitterKeepLinks;
  if (input.labels !== undefined) body.labelIds = input.labels;
  if (input.firstComments !== undefined) body.firstComments = full.firstComments;
  if (input.threadReplies !== undefined) body.threadReplies = full.threadReplies ?? [];
  if (input.platformThumbnails !== undefined) body.platformThumbnails = full.platformThumbnails;
  if (input.platformAspectRatios !== undefined) body.platformAspectRatios = full.platformAspectRatios;
  if (input.platformMedia !== undefined) body.platformMedia = full.platformMedia ?? [];

  if (targetsChanged) {
    const { platforms, ...rest } = full;
    const carried: PostTargets = {};
    for (const [key, value] of Object.entries(rest)) {
      if (
        key.endsWith('ConnectionIds') ||
        key.endsWith('Configs') ||
        key === 'pageIds' ||
        key === 'manualChannelIds' ||
        key === 'publishManuallyAccountIds'
      ) {
        Object.assign(carried, { [key]: value });
      }
    }
    Object.assign(body, carried);
    if (options.platform.length > 0) body.platforms = platforms;
    if (mediaUrls.length > 0) body.mediaUrls = mediaUrls;
  }

  let fetched: SocialPost | undefined;
  const currentPost = async (): Promise<SocialPost> => (fetched ??= await getPost(id));

  if (input.alt?.length) {
    body.mediaAltTexts = input.alt;

    if (body.platforms === undefined) {
      if (targetsChanged) {
        throw new CliError('Alt text is only saved together with the full target set.', {
          exitCode: ExitCode.USAGE,
          hint: 'Add --platform for every platform of the post, or drop --account to keep the current targets',
        });
      }
      const current = await currentPost();
      const kept = targetsFromPost(current);
      if (kept.platforms.length === 0) {
        throw new CliError('This post has no targets to attach alt text to.', {
          exitCode: ExitCode.VALIDATION,
          hint: 'Pass --platform and --account with --alt',
        });
      }
      Object.assign(body, kept.targets);
      body.platforms = kept.platforms;
      if (kept.platformTexts.length > 0 && body.platformTexts === undefined) {
        body.platformTexts = kept.platformTexts;
      }
    }
  }

  if (storedConfigPlatforms.length > 0) {
    const patch = buildConfigs(input, storedAccountRouting(await currentPost(), storedConfigPlatforms));
    for (const [field, entries] of Object.entries(patch) as [string, Record<string, unknown>[]][]) {
      const stored = (body as Record<string, unknown>)[field] as Record<string, unknown>[] | undefined;
      Object.assign(body, {
        [field]: stored
          ? stored.map((entry) => {
              const sent = entries.find((candidate) => (candidate.connectionId ?? candidate.pageId) === (entry.connectionId ?? entry.pageId));
              return sent ? { ...entry, ...sent } : entry;
            })
          : entries,
      });
    }
  }

  if (Object.keys(body).length === 0) {
    throw new CliError('Nothing to update.', {
      exitCode: ExitCode.USAGE,
      hint: 'Pass at least one of --text, --file, --at, --timezone, --type, --thumbnail, --alt, --first-comment, --first-comment-delay, --thread-reply, --clear-threads, --thumbnail-for, --media-for, --clear-platform-media, --aspect-ratio, --x-keep-links, --label, --clear-labels or --platform',
    });
  }

  if (!options.dryRun && !options.printBody) await uploadExtrasMedia(body, quiet);

  if (options.dryRun || options.printBody) {
    const boards = await resolvePinterestBoardNames(pinterestConfigsOf(body), quiet);
    if (isMachine()) {
      printResult('post.update', body, dryRunMeta(boards));
      return;
    }
    print(JSON.stringify(body, null, 2));
    printPinterestBoardChoices(boards);
    hint('nothing was sent');
    return;
  }

  const post = await updatePost(id, body);

  if (isMachine()) {
    printResult('post.update', post);
    return;
  }

  success(`Post updated  ${formatId(post.id)}`);
  printKeyValues([
    ['status', post.status],
    ['when', post.scheduledAt ? formatAbsolute(new Date(post.scheduledAt), { timezone: post.timezone || 'UTC' }) : 'not scheduled'],
    ['platforms', platformsOf(post).join(', ') || '—'],
  ]);
}

async function runDelete(id: string, options: GlobalOptions): Promise<void> {
  if (!options.yes) {
    const post = await getPost(id);
    const platforms = platformsOf(post).join(' + ') || 'no platforms';
    const proceed = await promptConfirm(`Delete ${formatId(post.id)} (${post.status}, ${platforms})?`, {
      assumeYes: Boolean(options.yes),
    });
    if (!proceed) {
      throw new CliError('Cancelled.', { exitCode: ExitCode.CANCELLED });
    }
  }

  const deleted = await deletePost(id);

  if (isMachine()) {
    printResult('post.delete', deleted);
    return;
  }

  success('Deleted');
}

interface SetLabelsOptions {
  label: string[];
  clearLabels?: boolean;
}

async function runSetLabels(id: string, options: SetLabelsOptions): Promise<void> {
  if (options.clearLabels && options.label.length > 0) {
    throw new CliError('Pass --clear-labels or the labels to keep, not both.', {
      exitCode: ExitCode.USAGE,
      hint: 'The labels you pass replace every stored label, so --clear-labels is only needed to remove them all',
    });
  }
  if (!options.clearLabels && options.label.length === 0) {
    throw new CliError('Pass --label <labelId> or --clear-labels.', {
      exitCode: ExitCode.USAGE,
      hint: 'Find label ids with: adaptlypost labels list',
    });
  }

  const post = await setPostLabels(id, options.label);

  if (isMachine()) {
    printResult('post.labels', post);
    return;
  }

  success(`Labels set  ${formatId(post.id)}`);
  printKeyValues([
    ['status', post.status],
    ['labels', labelNames(post)],
  ]);
}

async function runUnschedule(id: string): Promise<void> {
  const post = await unschedulePost(id);

  if (isMachine()) {
    printResult('post.unschedule', post);
    return;
  }

  success(`Unscheduled  ${formatId(post.id)}`);
  printKeyValues([
    ['status', post.status],
    ['publish', `adaptlypost post publish ${post.id} --at <when>`],
  ]);
}

interface PublishOptions extends GlobalOptions {
  at?: string;
  now?: boolean;
  queue?: string;
  queuePosition?: string;
}

async function runPublish(id: string, options: PublishOptions): Promise<void> {
  if (options.now && options.at !== undefined) {
    throw new CliError('Pass --at or --now, not both.', {
      exitCode: ExitCode.USAGE,
      hint: '--at schedules the draft, --now publishes it right away',
    });
  }

  if (options.queue !== undefined && (options.at !== undefined || options.now)) {
    throw new CliError('Pass --queue, --at or --now, only one of them.', {
      exitCode: ExitCode.USAGE,
      hint: "--queue schedules the draft for the queue's next free time",
    });
  }

  if (options.queuePosition !== undefined && options.queue === undefined) {
    throw new CliError('--queue-position needs --queue <id>.', {
      exitCode: ExitCode.USAGE,
      hint: 'List the queues with: adaptlypost queues list',
    });
  }

  const timezone = resolveTimezone(options.timezone);
  const publishDraftRequest: PublishDraftRequest = { timezone };
  if (options.at !== undefined) publishDraftRequest.scheduledAt = toIso(parseWhen(options.at, { timezone }));
  if (options.now) publishDraftRequest.publishNow = true;
  if (options.queue !== undefined) publishDraftRequest.queueId = options.queue.trim();
  if (options.queuePosition !== undefined) {
    publishDraftRequest.queuePosition = normalizeQueuePosition(options.queuePosition);
  }

  const published = await publishDraft(id, publishDraftRequest);

  if (isMachine()) {
    printResult('post.publish', published);
    return;
  }

  if (awaitsApproval(published)) {
    success(`Sent for approval  ${formatId(published.postId)}`);
    if (published.scheduledAt) {
      const date = new Date(published.scheduledAt);
      printKeyValues([['planned', `${formatAbsolute(date, { timezone })} (${formatRelative(date)})`]]);
    }
    warn(APPROVAL_NOTE);
    return;
  }

  if (published.isScheduled && published.scheduledAt) {
    const date = new Date(published.scheduledAt);
    success(`Scheduled  ${formatId(published.postId)}`);
    printKeyValues([
      ['when', `${formatAbsolute(date, { timezone })} (${formatRelative(date)})`],
      ['watch', `adaptlypost post watch ${published.postId}`],
    ]);
    return;
  }

  success(`Publishing  ${formatId(published.postId)}`);
  printKeyValues([
    ['queued', published.queuedPlatforms.join(', ') || '—'],
    ['watch', `adaptlypost post watch ${published.postId}`],
  ]);
}

const resultLink = (result: PostResult): string => {
  if (result.status === 'FAILED') return result.errorMessage ?? 'failed';
  if (result.status === 'AWAITING_MANUAL') return 'post it yourself, then mark it posted';
  if (result.tiktokDraftFallback) return 'draft fallback';
  return result.platformPostId ?? '—';
};

async function runResults(id: string, options: GlobalOptions): Promise<void> {
  const response = await listPostResults(id);

  if (isMachine()) {
    printResult('post.results', response.results, {
      postId: response.postId,
      status: response.status,
      total: response.results.length,
    });
    printFieldHints(response.results);
    return;
  }

  const timezone = resolveTimezone(options.timezone);

  print(`${formatId(response.postId)} · ${response.status}`);
  print('');

  printTable(response.results, [
    { header: 'PLATFORM ID', value: (result) => formatId(result.platformId) },
    { header: 'PLATFORM', value: (result) => result.platform },
    { header: 'ACCOUNT', value: (result) => result.accountName ?? '—' },
    { header: 'STATUS', value: (result) => result.status },
    {
      header: 'PUBLISHED',
      value: (result) => (result.publishedAt ? formatAbsolute(new Date(result.publishedAt), { timezone, withZone: false }) : '—'),
    },
    { header: 'LINK / ERROR', value: resultLink },
    ...(response.results.some((result) => result.editableFields.length > 0) ? [{ header: 'EDITABLE', value: editableCell }] : []),
  ]);

  const failed = response.results.filter((result) => result.status === 'FAILED');

  if (failed.length > 0) {
    print('');
    print(`retry: adaptlypost post retry ${response.postId} ${failed.map((result) => `--platform-id ${result.platformId}`).join(' ')}`);
  }

  const awaiting = response.results.filter((result) => result.status === 'AWAITING_MANUAL');
  if (awaiting.length > 0) {
    print('');
    for (const result of awaiting) {
      print(`mark posted: adaptlypost post mark-posted ${response.postId} ${result.platformId} --url <link>`);
    }
  }

  if (response.results.some((result) => result.editableFields.length > 0)) {
    print('');
    print(`edit live: adaptlypost post edit-live ${response.postId} <platformId> --text <text>`);
  }
}

interface MarkPostedOptions {
  url?: string;
}

async function runMarkPosted(id: string, platformId: string, options: MarkPostedOptions): Promise<void> {
  const request: MarkPostedRequest = {};
  if (options.url !== undefined) {
    const postUrl = options.url.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(postUrl)) {
      throw new CliError(`--url must be the http or https link of the live post, got "${options.url}".`, {
        exitCode: ExitCode.USAGE,
        hint: 'Leave --url out when the post has no link',
      });
    }
    request.postUrl = postUrl;
  }

  const post = await markPostPosted(id, platformId, request);

  if (isMachine()) {
    printResult('post.mark-posted', post);
    return;
  }

  success(`Marked posted  ${formatId(platformId)}`);
  printKeyValues([['post', formatId(post.id)], ['status', post.status], ...(request.postUrl ? [['link', request.postUrl] as [string, string]] : [])]);
}

export const PUBLISHED_POST_EDIT_HINTS: Record<string, string> = {
  published_post_not_found: 'The post has no platform entry with that id. Take the platform id from: adaptlypost post results <postId>',
  published_post_not_published: 'Only an entry AdaptlyPost published can be edited. Check its status with: adaptlypost post results <postId>',
  published_post_edit_unsupported: "The platform's API cannot edit this published post. Change it on the platform itself.",
  published_post_field_unsupported: 'Send only the fields under EDITABLE in: adaptlypost post results <postId>',
  published_post_edit_empty: 'Pass at least one of --text, --text-file, --title or --tag',
  published_post_account_disconnected: 'The account that published it is no longer connected. Reconnect it on the Connectors page in AdaptlyPost.',
  published_post_edit_reconnect_required:
    'The platform refused the stored login. Reconnect the account on the Connectors page in AdaptlyPost; retrying will not help.',
  published_post_gone: 'The post no longer exists on the platform.',
  published_post_edit_rate_limited: "The platform's rate limit or quota is used up. Try again later.",
  published_post_edit_refused: 'Fix the text and send it again. The message above says why the platform refused it.',
  published_post_edit_unavailable:
    'The platform did not answer and may still have applied the edit. Check the post with "adaptlypost post view <postId>" before you try again.',
};

export function withPublishedPostEditHint(error: unknown): unknown {
  if (!isApiError(error)) return error;
  const extra = PUBLISHED_POST_EDIT_HINTS[error.code];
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

interface EditLiveOptions extends GlobalOptions {
  text?: string;
  textFile?: string;
  title?: string;
  tag: string[];
}

async function editLiveText(options: EditLiveOptions): Promise<string | undefined> {
  if (options.text !== undefined && options.textFile !== undefined) {
    throw new CliError('Pass --text or --text-file, not both.', { exitCode: ExitCode.USAGE });
  }
  if (options.textFile !== undefined) return (await readSource(options.textFile)).trim();
  if (options.text === undefined) return undefined;
  return options.text === '-' ? (await readSource('-')).trim() : options.text;
}

async function buildEditLiveRequest(options: EditLiveOptions): Promise<EditPublishedPostRequest> {
  const request: EditPublishedPostRequest = {};
  const text = await editLiveText(options);
  if (text !== undefined) {
    if (text.trim() === '') throw new CliError('The new text is empty.', { exitCode: ExitCode.USAGE });
    request.text = text;
  }
  if (options.title !== undefined) {
    const title = options.title.trim();
    if (title === '') throw new CliError('--title is empty.', { exitCode: ExitCode.USAGE });
    request.title = title;
  }
  if (options.tag.length > 0) {
    const tags = options.tag.map((tag) => tag.trim());
    if (tags.includes('')) throw new CliError('--tag is empty.', { exitCode: ExitCode.USAGE });
    request.tags = tags;
  }
  if (Object.keys(request).length === 0) {
    throw new CliError('Nothing to change.', { exitCode: ExitCode.USAGE, hint: PUBLISHED_POST_EDIT_HINTS.published_post_edit_empty });
  }
  return request;
}

const editLiveChanges = (request: EditPublishedPostRequest): [string, string][] => [
  ...(request.text === undefined ? [] : [['text', oneLine(request.text)] as [string, string]]),
  ...(request.title === undefined ? [] : [['title', request.title] as [string, string]]),
  ...(request.tags === undefined ? [] : [['tags', request.tags.join(', ')] as [string, string]]),
];

async function confirmEditLive(postId: string, platformId: string, request: EditPublishedPostRequest): Promise<void> {
  const post = await getPost(postId);
  const target = post.platforms.find((entry) => entry.id === platformId);
  const where = target
    ? `${target.platform} post on ${target.accountName ?? target.connectionId ?? target.pageId ?? 'the account'}`
    : `entry ${formatId(platformId)}`;
  printKeyValues(editLiveChanges({ ...request, text: undefined }));
  if (request.text !== undefined) print(request.text);
  const proceed = await promptConfirm(`Replace the live ${where}? The public sees the change at once.`, { assumeYes: false });
  if (!proceed) throw new CliError('Cancelled.', { exitCode: ExitCode.CANCELLED });
}

async function runEditLive(postId: string, platformId: string, options: EditLiveOptions): Promise<void> {
  const request = await buildEditLiveRequest(options);
  if (!options.yes) await confirmEditLive(postId, platformId, request);

  let post: SocialPost;
  try {
    post = await editPublishedPost(postId, platformId, request);
  } catch (error) {
    throw withPublishedPostEditHint(error);
  }

  if (isMachine()) {
    printResult('post.edit-live', post);
    return;
  }

  const target = post.platforms.find((entry) => entry.id === platformId);
  success(`Edited live  ${formatId(platformId)}`);
  printKeyValues([['post', formatId(post.id)], ...(target ? [['platform', target.platform] as [string, string]] : []), ...editLiveChanges(request)]);
}

interface RetryOptions extends GlobalOptions {
  platformId: string[];
  platform: PlatformType[];
  failed?: boolean;
}

async function runRetry(id: string, options: RetryOptions): Promise<void> {
  let platformIds: string[] = [...options.platformId, ...options.platform];

  if (options.failed) {
    const response = await listPostResults(id);
    platformIds = [
      ...new Set([...platformIds, ...response.results.filter((result) => result.status === 'FAILED').map((result) => result.platformId)]),
    ];
  }

  const retried = await retryFailedPlatforms(id, platformIds.length > 0 ? { platformIds } : {});

  if (isMachine()) {
    printResult('post.retry', retried);
    return;
  }

  const scope = platformIds.length > 0 ? `${platformIds.length} platform(s)` : 'every failed platform';
  success(`Retrying ${scope} on ${formatId(retried.postId)}`);
  printKeyValues([
    ['queued', retried.queuedPlatforms.join(', ') || '—'],
    ['watch', `adaptlypost post watch ${retried.postId}`],
  ]);
}

type WatchEvent = { kind: 'result'; result: PostResult; at: Date } | { kind: 'done'; status: PostStatus };

interface WatchOptions extends GlobalOptions {
  timeout: string;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

async function waitForSchedule(post: SocialPost, timezone: string): Promise<void> {
  if (!post.scheduledAt) return;

  const target = new Date(post.scheduledAt).getTime() - WATCH_LEAD_MS;
  let remaining = target - Date.now();
  if (remaining <= 0) return;

  hint(`Scheduled for ${formatAbsolute(new Date(post.scheduledAt), { timezone })}, waiting ${formatDuration(remaining)}`);

  while (remaining > 0) {
    await sleep(Math.min(remaining, 15_000));
    remaining = target - Date.now();
  }
}

async function runWatch(id: string, options: WatchOptions): Promise<void> {
  const timezone = resolveTimezone(options.timezone);
  const timeoutMs = parseDuration(options.timeout);

  if (timeoutMs === null || timeoutMs <= 0) {
    throw new CliError(`--timeout must be a duration such as 30m, got "${options.timeout}".`, {
      exitCode: ExitCode.USAGE,
    });
  }

  const post = await getPost(id);

  if (!isMachine()) {
    print(`Watching ${formatId(post.id)} (${post.platforms?.length ?? 0} platforms). Ctrl-C to stop.`);
  }

  await waitForSchedule(post, timezone);

  const startedAt = Date.now();
  let latest: PostResultsResponse | undefined;
  let finished = false;

  const result = await poll<WatchEvent>({
    intervalMs: 5_000,
    maxIntervalMs: 60_000,
    timeoutMs,
    label: 'platform results',
    key: (event) => (event.kind === 'done' ? '__done__' : event.result.platformId),
    until: (event) => event.kind === 'done',
    fetchPage: async (cursor: Cursor) => {
      const response = await listPostResults(id);
      latest = response;

      const items: WatchEvent[] = response.results
        .filter((entry) => TERMINAL_PLATFORM_STATUSES.has(entry.status))
        .map((entry) => ({ kind: 'result' as const, result: entry, at: new Date() }));

      const allTerminal = response.results.length > 0 && items.length === response.results.length;

      if (allTerminal || TERMINAL_POST_STATUSES.has(response.status)) {
        finished = true;
        items.push({ kind: 'done', status: response.status });
      }

      return { items, cursor };
    },
    onItem: (event) => {
      if (event.kind !== 'result') return;
      if (isMachine()) return;
      const line = [clock(event.at, timezone), event.result.platform.padEnd(10), event.result.status.padEnd(10), resultLink(event.result)].join('  ');
      print(line);
    },
  });

  const results = latest?.results ?? [];
  const published = results.filter((entry) => entry.status === 'PUBLISHED').length;
  const failed = results.filter((entry) => entry.status === 'FAILED').length;
  const awaiting = results.filter((entry) => entry.status === 'AWAITING_MANUAL').length;

  if (isMachine()) {
    printResult('post.watch', results, {
      postId: id,
      status: latest?.status ?? post.status,
      published,
      failed,
      awaiting,
      reason: result.reason,
    });
  }

  if (!finished) {
    throw new CliError(
      `Timed out after ${formatDuration(timeoutMs)} with ${results.length - published - failed - awaiting} platform(s) still pending.`,
      { exitCode: ExitCode.NETWORK, hint: `adaptlypost post results ${id}` }
    );
  }

  if (!isMachine()) {
    const summary = [
      `Finished in ${formatDuration(Date.now() - startedAt)} · ${published} published, ${failed} failed`,
      ...(awaiting > 0 ? [`${awaiting} to post yourself`] : []),
    ].join(', ');
    if (failed > 0) failure(summary);
    else success(summary);
    if (awaiting > 0) hint(`mark them posted: adaptlypost post results ${id}`);
  }

  if (failed > 0) {
    throw new CliError(`${failed} of ${results.length} platform(s) failed.`, {
      exitCode: ExitCode.GENERIC,
      hint: `adaptlypost post retry ${id} --failed`,
    });
  }
}

const BULK_LABELS_HINT = 'Put them on each post afterwards with "adaptlypost post update <id> --label <labelId>"';
const LABEL_COLUMN = /^(labels?|labelids)$/i;

const CORE_COLUMNS = new Set(['text', 'scheduledAt', 'contentType', 'media', 'alt', 'thumbnail', 'thumbnailMs']);

const splitList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

const altLines = (value: string): string[] => {
  const lines = value.split(/\r?\n/).map((line) => line.trim());
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
};

interface BulkRow {
  line: number;
  item: BulkPostInput;
  mediaRefs: string[];
  configs: PostInput['platformConfigs'];
}

interface BulkRowDraft extends Omit<BulkRow, 'item'> {
  item: Omit<BulkPostInput, 'contentType'> & { contentType: ContentType };
}

function refuseDocumentRows(rows: BulkRowDraft[]): BulkRow[] {
  return rows.map((row) => {
    const { contentType } = row.item;
    if (contentType === 'DOCUMENT' || row.configs?.LINKEDIN) {
      throw new CliError(`Row ${row.line}: LinkedIn document posts, reshares and link cards cannot be bulk scheduled.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Create each one with "adaptlypost post create --type DOCUMENT", "--li-reshare" or "--li-link"',
      });
    }
    return { ...row, item: { ...row.item, contentType } };
  });
}

const PLATFORM_COLUMN_PREFIXES = [
  'text',
  'config',
  'firstComment',
  'firstCommentDelay',
  'firstCommentMedia',
  'thread',
  'threadMedia',
  'thumbnail',
  'thumbnailMs',
  'media',
  'alt',
  'aspectRatio',
  'fit',
] as const;
type PlatformColumnPrefix = (typeof PLATFORM_COLUMN_PREFIXES)[number];

const NUMBERED_COLUMN_PREFIXES: readonly PlatformColumnPrefix[] = ['thread', 'threadMedia'];

const PLATFORM_COLUMN = /^([A-Za-z]+?)(\d*)_([A-Za-z_]+)$/;

function platformColumn(header: string): { prefix: PlatformColumnPrefix; platform: string; reply: number } | undefined {
  const match = PLATFORM_COLUMN.exec(header);
  const prefix = match?.[1] as PlatformColumnPrefix | undefined;
  if (!match || !prefix || !PLATFORM_COLUMN_PREFIXES.includes(prefix)) return undefined;
  const reply = Number(match[2] || 0);
  const numbered = NUMBERED_COLUMN_PREFIXES.includes(prefix);
  if (numbered !== reply > 0 || reply > THREAD_MAX_REPLIES) return undefined;
  return { prefix, platform: match[3] ?? '', reply };
}

const columnPattern = (prefix: PlatformColumnPrefix): string =>
  NUMBERED_COLUMN_PREFIXES.includes(prefix) ? `${prefix}<N>_<PLATFORM>` : `${prefix}_<PLATFORM>`;

function readBulkColumns(headers: string[]): void {
  const labelColumn = headers.find((header) => LABEL_COLUMN.test(header));
  if (labelColumn !== undefined) {
    throw new CliError(`CSV column "${labelColumn}": labels are not available for bulk scheduling.`, {
      exitCode: ExitCode.VALIDATION,
      hint: BULK_LABELS_HINT,
    });
  }

  const unknown = headers.filter((header) => !CORE_COLUMNS.has(header) && !platformColumn(header));

  if (unknown.length > 0) {
    throw new CliError(`Unknown CSV column(s): ${unknown.join(', ')}.`, {
      exitCode: ExitCode.VALIDATION,
      hint: `Known columns: ${[...CORE_COLUMNS].join(', ')}, ${PLATFORM_COLUMN_PREFIXES.map(columnPattern).join(', ')} (N from 1 to ${THREAD_MAX_REPLIES})`,
    });
  }
}

function bulkRowFromRecord(record: Record<string, string>, line: number, timezone: string, queued: boolean): BulkRowDraft {
  const text = (record.text ?? '').trim();
  const mediaRefs = splitList(record.media);
  const alt = splitList(record.alt);

  if (alt.length > 0 && alt.length > mediaRefs.length) {
    throw new CliError(`Row ${line}: ${alt.length} alt texts for ${mediaRefs.length} media file(s).`, {
      exitCode: ExitCode.VALIDATION,
      hint: 'Give one alt text per media file, in the same order, separated by ;',
    });
  }

  if (text === '' && mediaRefs.length === 0) {
    throw new CliError(`Row ${line}: text or media is required.`, {
      exitCode: ExitCode.VALIDATION,
    });
  }

  const rawWhen = (record.scheduledAt ?? '').trim();
  if (rawWhen === '' && !queued) {
    throw new CliError(`Row ${line}: scheduledAt is required.`, {
      exitCode: ExitCode.VALIDATION,
      hint: "Fill it in, or pass --queue <id> to give every row the queue's next free time",
    });
  }

  let scheduledAt: string | undefined;
  try {
    scheduledAt = rawWhen === '' ? undefined : toIso(parseWhen(rawWhen, { timezone }));
  } catch {
    throw new CliError(`Row ${line}: scheduledAt "${rawWhen}" is not a valid date.`, {
      exitCode: ExitCode.VALIDATION,
    });
  }

  const contentTypeRaw = (record.contentType ?? '').trim();
  const contentType: ContentType = contentTypeRaw ? normalizeContentType(contentTypeRaw) : inferContentTypeFromReferences(mediaRefs);

  const platformTexts: PlatformText[] = [];
  const configs: PostInput['platformConfigs'] = {};
  const extrasInput: PostInput = {};
  const threadCells = new Map<PlatformType, Map<number, ThreadReplyInput>>();

  const replyCell = (platform: PlatformType, reply: number): ThreadReplyInput => {
    const cells = threadCells.get(platform) ?? new Map<number, ThreadReplyInput>();
    threadCells.set(platform, cells);
    const cell = cells.get(reply) ?? { text: '', media: [] };
    cells.set(reply, cell);
    return cell;
  };

  for (const [column, value] of Object.entries(record)) {
    if (value.trim() === '') continue;

    const target = platformColumn(column);
    if (!target) continue;
    const platform = normalizePlatformName(target.platform);

    if (target.prefix === 'text') {
      platformTexts.push({ platform, text: value });
      continue;
    }

    if (target.prefix === 'firstComment') {
      setFirstComment(extrasInput, platform, value);
      continue;
    }

    if (target.prefix === 'firstCommentMedia') {
      setFirstCommentMedia(extrasInput, platform, splitList(value));
      continue;
    }

    if (target.prefix === 'firstCommentDelay') {
      const minutes = Number(value);
      if (!Number.isInteger(minutes) || minutes < 0) {
        throw new CliError(`Row ${line}: ${column} must be a whole number of minutes.`, { exitCode: ExitCode.VALIDATION });
      }
      setFirstCommentDelay(extrasInput, platform, minutes);
      continue;
    }

    if (target.prefix === 'thread') {
      replyCell(platform, target.reply).text = value;
      continue;
    }

    if (target.prefix === 'threadMedia') {
      replyCell(platform, target.reply).media = splitList(value);
      continue;
    }

    if (target.prefix === 'thumbnail') {
      setPlatformThumbnail(extrasInput, platform, { thumbnailUrl: value.trim() });
      continue;
    }

    if (target.prefix === 'thumbnailMs') {
      const ms = Number(value);
      if (!Number.isInteger(ms) || ms < 0) {
        throw new CliError(`Row ${line}: ${column} must be a whole number.`, { exitCode: ExitCode.VALIDATION });
      }
      setPlatformThumbnail(extrasInput, platform, { thumbnailTimestampMs: ms });
      continue;
    }

    if (target.prefix === 'media') {
      setPlatformMedia(extrasInput, platform, { media: splitList(value) });
      continue;
    }

    if (target.prefix === 'alt') {
      setPlatformMedia(extrasInput, platform, { alt: altLines(value) });
      continue;
    }

    if (target.prefix === 'aspectRatio') {
      setPlatformAspectRatio(extrasInput, platform, { aspectRatio: normalizeAspectRatio(value, ExitCode.VALIDATION) });
      continue;
    }

    if (target.prefix === 'fit') {
      setPlatformAspectRatio(extrasInput, platform, { fit: normalizeAspectRatioFit(value, ExitCode.VALIDATION) });
      continue;
    }

    if (target.prefix === 'config') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch (error) {
        throw new CliError(`Row ${line}: config_${platform} is not valid JSON.`, {
          exitCode: ExitCode.VALIDATION,
          cause: error,
        });
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new CliError(`Row ${line}: config_${platform} must be a JSON object.`, {
          exitCode: ExitCode.VALIDATION,
        });
      }
      assertConfigKeys(platform, parsed, `Row ${line}: `);
      configs[platform] = parsed as Record<string, never>;
    }
  }

  const item: BulkRowDraft['item'] = { contentType };
  if (scheduledAt !== undefined) item.scheduledAt = scheduledAt;
  if (text !== '') item.text = text;
  if (alt.length > 0) item.mediaAltTexts = alt;
  if (platformTexts.length > 0) item.platformTexts = platformTexts;
  if ((record.thumbnail ?? '').trim() !== '') item.thumbnailUrl = record.thumbnail.trim();
  if ((record.thumbnailMs ?? '').trim() !== '') {
    const ms = Number(record.thumbnailMs);
    if (!Number.isInteger(ms) || ms < 0) {
      throw new CliError(`Row ${line}: thumbnailMs must be a whole number.`, {
        exitCode: ExitCode.VALIDATION,
      });
    }
    item.thumbnailTimestampMs = ms;
  }

  for (const [platform, cells] of threadCells) {
    const last = Math.max(...cells.keys());
    const replies = Array.from({ length: last }, (_unused, index) => {
      const cell = cells.get(index + 1);
      if (!cell) {
        throw new CliError(`Row ${line}: thread${index + 1}_${platform} is empty, but thread${last}_${platform} is not.`, {
          exitCode: ExitCode.VALIDATION,
          hint: 'Number the replies of a row from 1 without gaps',
        });
      }
      return cell;
    });
    setThreadReplies(extrasInput, platform, replies);
  }

  const extras = buildPlatformExtras(extrasInput, `Row ${line}: `);
  assertExtrasFitPost(extras, contentType, undefined, `Row ${line}: `);
  Object.assign(item, extras);

  return { line, item, mediaRefs, configs: Object.keys(configs).length > 0 ? configs : undefined };
}

async function rowsFromDirectory(path: string, timezone: string, queued: boolean): Promise<BulkRowDraft[]> {
  const entries = (await readdir(path)).filter((name) => /\.(md|markdown)$/i.test(name)).sort();

  if (entries.length === 0) {
    throw new CliError(`No markdown files in ${path}.`, { exitCode: ExitCode.USAGE });
  }

  const rows: BulkRowDraft[] = [];

  for (const [index, name] of entries.entries()) {
    const input = parsePostInput(await readSource(join(path, name)));

    if (input.recurrence) {
      throw new CliError(`${name}: recurring posts cannot be bulk scheduled.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Create each one with "adaptlypost post create --repeat"',
      });
    }

    if (input.at === undefined && !queued) {
      throw new CliError(`${name} has no "at" in its frontmatter.`, {
        exitCode: ExitCode.VALIDATION,
        hint: "Add one, or pass --queue <id> to give every file the queue's next free time",
      });
    }

    if (input.queueId !== undefined || input.queuePosition !== undefined || input.publishManually !== undefined) {
      throw new CliError(`${name}: a queue and accounts posted by hand apply to the whole batch, not one file.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Pass --queue, --queue-position or --publish-manually to post bulk instead',
      });
    }

    if (input.twitterKeepLinks !== undefined) {
      throw new CliError(`${name}: keeping X links is not available for bulk scheduling.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Create the post with "adaptlypost post create --x-keep-links"',
      });
    }

    if (input.labels !== undefined) {
      throw new CliError(`${name}: labels are not available for bulk scheduling.`, {
        exitCode: ExitCode.VALIDATION,
        hint: BULK_LABELS_HINT,
      });
    }

    for (const [platform, config] of Object.entries(input.platformConfigs ?? {})) {
      assertConfigKeys(platform as PlatformType, config, `${name}: `);
    }

    const item: BulkRowDraft['item'] = {
      contentType: input.contentType ?? inferContentTypeFromReferences(input.media ?? []),
    };
    if (input.at !== undefined) item.scheduledAt = toIso(parseWhen(input.at, { timezone: input.timezone ?? timezone }));

    if (input.text !== undefined) item.text = input.text;
    if (input.thumbnail !== undefined) item.thumbnailUrl = input.thumbnail;
    if (input.thumbnailMs !== undefined) item.thumbnailTimestampMs = input.thumbnailMs;

    const platformTexts = Object.entries(input.platformTexts ?? {}).map(([platform, text]) => ({
      platform: platform as PlatformType,
      text,
    }));
    if (platformTexts.length > 0) item.platformTexts = platformTexts;

    if (input.media?.length && input.alt?.length) item.mediaAltTexts = input.alt;

    const extras = buildPlatformExtras(input, `${name}: `);
    assertExtrasFitPost(extras, item.contentType, undefined, `${name}: `);
    Object.assign(item, extras);

    rows.push({
      line: index + 1,
      item,
      mediaRefs: input.media ?? [],
      configs: input.platformConfigs,
    });
  }

  return rows;
}

interface BulkOptions extends GlobalOptions {
  csv?: string;
  jsonFile?: string;
  dir?: string;
  platform: PlatformType[];
  account: string[];
  queue?: string;
  queuePosition?: string;
  publishManually: string[];
  dryRun?: boolean;
  printBody?: boolean;
}

async function runBulk(options: BulkOptions): Promise<void> {
  const sources = [options.csv, options.jsonFile, options.dir].filter(Boolean);

  if (sources.length !== 1) {
    throw new CliError('Pass exactly one of --csv, --json-file or --dir.', {
      exitCode: ExitCode.USAGE,
    });
  }

  if (options.queuePosition !== undefined && options.queue === undefined) {
    throw new CliError('--queue-position needs --queue <id>.', {
      exitCode: ExitCode.USAGE,
      hint: 'List the queues with: adaptlypost queues list',
    });
  }

  const quiet = Boolean(options.quiet) || isQuiet();
  const timezone = resolveTimezone(options.timezone);
  const queued = options.queue !== undefined;
  const queue: Pick<BulkSchedulePostsRequest, 'queueId' | 'queuePosition'> = {};
  if (options.queue !== undefined) queue.queueId = options.queue.trim();
  if (options.queuePosition !== undefined) queue.queuePosition = normalizeQueuePosition(options.queuePosition);

  if (options.jsonFile !== undefined) {
    if (queued || options.publishManually.length > 0) {
      throw new CliError('--queue, --queue-position and --publish-manually do not apply to --json-file.', {
        exitCode: ExitCode.USAGE,
        hint: 'Put queueId, queuePosition and publishManuallyAccountIds in the JSON body',
      });
    }
    await runBulkFromJson(options.jsonFile, options);
    return;
  }

  let drafts: BulkRowDraft[];
  let sourceLabel: string;

  if (options.csv !== undefined) {
    const table = readCsv(await readSource(options.csv), { strict: false });
    readBulkColumns(table.headers);
    drafts = table.records.map((record) => bulkRowFromRecord(record.record, record.line, timezone, queued));
    sourceLabel = options.csv === '-' ? 'stdin' : options.csv;
  } else {
    drafts = await rowsFromDirectory(options.dir as string, timezone, queued);
    sourceLabel = options.dir as string;
  }

  if (drafts.length === 0) {
    throw new CliError('Nothing to schedule.', { exitCode: ExitCode.VALIDATION });
  }

  const rows = refuseDocumentRows(drafts);

  if (!isMachine()) print(`Read ${rows.length} rows from ${sourceLabel}`);

  const references = [
    ...new Set(
      rows.flatMap((row) => [
        ...row.mediaRefs,
        ...firstCommentMediaReferences(row.item.firstComments),
        ...threadReplyMediaReferences(row.item.threadReplies),
        ...platformMediaReferences(row.item.platformMedia),
      ])
    ),
  ];
  const uploaded =
    references.length === 0 || options.printBody
      ? new Map<string, string>()
      : await (async () => {
          const progress = quiet || isMachine() ? null : spinner(`Uploading ${references.length} file(s)…`);
          try {
            return await uploadLocalMedia(references);
          } finally {
            progress?.stop();
          }
        })();

  for (const row of rows) {
    if (row.item.firstComments) row.item.firstComments = withFirstCommentMediaUrls(row.item.firstComments, uploaded);
    if (row.item.threadReplies) row.item.threadReplies = withThreadReplyMediaUrls(row.item.threadReplies, uploaded);
    if (row.item.platformMedia) row.item.platformMedia = withPlatformMediaUrls(row.item.platformMedia, uploaded);
    if (row.mediaRefs.length === 0) continue;
    const urls = row.mediaRefs.map((reference) => uploaded.get(reference) ?? reference);
    row.item.mediaUrls = urls;
  }

  const accounts = options.account.length > 0 ? await loadAccounts(quiet) : [];

  const groups = new Map<string, BulkRow[]>();
  for (const row of rows) {
    const signature = JSON.stringify(row.configs ?? {});
    groups.set(signature, [...(groups.get(signature) ?? []), row]);
  }

  const batches: { request: BulkSchedulePostsRequest; rows: BulkRow[] }[] = [];

  for (const [, groupRows] of groups) {
    const configs = groupRows[0]?.configs;
    const { platforms, targets } = buildTargets(
      {
        platforms: options.platform,
        accounts: options.account,
        platformConfigs: configs,
        publishManually: options.publishManually.length > 0 ? options.publishManually : undefined,
      },
      accounts
    );

    if (platforms.length === 0) {
      throw new CliError('No platform to post to.', {
        exitCode: ExitCode.USAGE,
        hint: 'Pass --platform TWITTER (repeatable) and --account <id>',
      });
    }

    for (let start = 0; start < groupRows.length; start += BULK_CHUNK) {
      const chunk = groupRows.slice(start, start + BULK_CHUNK);
      batches.push({
        rows: chunk,
        request: {
          platforms,
          timezone,
          posts: chunk.map((row) => row.item),
          ...targets,
          ...queue,
        },
      });
    }
  }

  if (options.printBody) {
    const boards = await resolvePinterestBoardNames(
      batches.flatMap((batch) => pinterestConfigsOf(batch.request)),
      quiet
    );
    if (isMachine()) {
      printResult(
        'post.bulk',
        batches.map((batch) => batch.request),
        dryRunMeta(boards)
      );
      return;
    }
    print(
      JSON.stringify(
        batches.map((batch) => batch.request),
        null,
        2
      )
    );
    printPinterestBoardChoices(boards);
    hint(`${batches.length} request(s), ${rows.length} posts, nothing was sent`);
    return;
  }

  if (options.dryRun) {
    const checked: BulkRowValidation[] = [];
    for (const batch of batches) {
      const response = await withProgress(`Checking ${batch.request.posts.length} posts…`, quiet, () => validateBulkPosts(batch.request));
      for (const { index, report } of response.results) {
        checked.push({ line: batch.rows[index]?.line ?? index + 1, report });
      }
    }
    reportBulkValidation(checked);
    return;
  }

  let scheduled = 0;
  let awaiting = 0;
  const failures: { line: number; message: string }[] = [];
  const outcomes: unknown[] = [];

  for (const [index, batch] of batches.entries()) {
    const response = await bulkSchedulePosts(batch.request);
    const batchAwaiting = response.results.filter(waitsForApproval).length;
    const batchScheduled = response.totalScheduled - batchAwaiting;
    scheduled += batchScheduled;
    awaiting += batchAwaiting;
    outcomes.push(...response.results);

    response.results.forEach((outcome, position) => {
      if (outcome.success) return;
      const row = batch.rows[position];
      failures.push({
        line: row?.line ?? position + 1,
        message: outcome.errorMessage ?? 'failed',
      });
    });

    if (!isMachine()) {
      const label = `Batch ${index + 1}/${batches.length} (${batch.request.posts.length} posts)`;
      const counts = [
        `${batchScheduled} scheduled`,
        ...(batchAwaiting > 0 ? [`${batchAwaiting} waiting for approval`] : []),
        ...(response.totalFailed > 0 ? [`${response.totalFailed} failed`] : []),
      ];
      print(`${label}  ✓ ${counts.join(', ')}`);
    }
  }

  const firstSlot = rows
    .map((row) => row.item.scheduledAt)
    .filter((slot): slot is string => Boolean(slot))
    .sort((a, b) => (a === b ? 0 : a < b ? -1 : 1))
    .at(0);

  if (isMachine()) {
    printResult('post.bulk', outcomes, {
      total: rows.length,
      scheduled,
      awaitingApproval: awaiting,
      failed: failures.length,
    });
  } else {
    if (failures.length > 0) {
      print('');
      for (const entry of failures) {
        failure(`row ${entry.line}  ${entry.message}`);
      }
    }

    print('');
    const summary = [`${scheduled} scheduled`, ...(awaiting > 0 ? [`${awaiting} waiting for approval`] : []), `${failures.length} failed`].join(
      ' · '
    );
    print(firstSlot && awaiting === 0 ? `${summary} · first goes out ${formatAbsolute(new Date(firstSlot), { timezone })}` : summary);
    if (awaiting > 0) warn(BULK_APPROVAL_NOTE);
  }

  if (failures.length > 0) {
    throw new CliError(`${failures.length} of ${rows.length} posts failed to schedule.`, {
      exitCode: ExitCode.GENERIC,
    });
  }
}

async function runBulkFromJson(path: string, options: BulkOptions): Promise<void> {
  const raw = await readSource(path);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CliError(`${path} is not valid JSON: ${(error as Error).message}`, {
      exitCode: ExitCode.USAGE,
      cause: error,
    });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CliError(`${path} must hold a bulk schedule object.`, {
      exitCode: ExitCode.VALIDATION,
    });
  }

  const request = parsed as BulkSchedulePostsRequest;

  if (!Array.isArray(request.posts) || request.posts.length === 0) {
    throw new CliError(`${path} has no posts.`, { exitCode: ExitCode.VALIDATION });
  }

  if (!Array.isArray(request.platforms) || request.platforms.length === 0) {
    throw new CliError(`${path} has no platforms.`, { exitCode: ExitCode.VALIDATION });
  }

  if ('labelIds' in request || request.posts.some((item) => 'labelIds' in item)) {
    throw new CliError(`${path}: labels are not available for bulk scheduling.`, {
      exitCode: ExitCode.VALIDATION,
      hint: BULK_LABELS_HINT,
    });
  }

  request.timezone = assertTimeZone(request.timezone ?? resolveTimezone(options.timezone));

  const chunks: BulkSchedulePostsRequest[] = [];
  for (let start = 0; start < request.posts.length; start += BULK_CHUNK) {
    chunks.push({ ...request, posts: request.posts.slice(start, start + BULK_CHUNK) });
  }

  if (options.printBody) {
    const boards = await resolvePinterestBoardNames(
      [...pinterestConfigsOf(request), ...request.posts.flatMap(pinterestConfigsOf)],
      Boolean(options.quiet) || isQuiet()
    );
    if (isMachine()) {
      printResult('post.bulk', chunks, dryRunMeta(boards));
      return;
    }
    print(JSON.stringify(chunks, null, 2));
    printPinterestBoardChoices(boards);
    hint(`${chunks.length} request(s), nothing was sent`);
    return;
  }

  if (options.dryRun) {
    const quiet = Boolean(options.quiet) || isQuiet();
    const checked: BulkRowValidation[] = [];
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const response = await withProgress(`Checking ${chunk.posts.length} posts…`, quiet, () => validateBulkPosts(chunk));
      for (const { index, report } of response.results) {
        checked.push({ line: chunkIndex * BULK_CHUNK + index + 1, report });
      }
    }
    reportBulkValidation(checked);
    return;
  }

  let scheduled = 0;
  let awaiting = 0;
  let failed = 0;
  const outcomes: unknown[] = [];

  for (const [index, chunk] of chunks.entries()) {
    const response = await bulkSchedulePosts(chunk);
    const chunkAwaiting = response.results.filter(waitsForApproval).length;
    scheduled += response.totalScheduled - chunkAwaiting;
    awaiting += chunkAwaiting;
    failed += response.totalFailed;
    outcomes.push(...response.results);

    response.results.forEach((outcome, position) => {
      if (outcome.success || isMachine()) return;
      failure(`row ${index * BULK_CHUNK + position + 1}  ${outcome.errorMessage ?? 'failed'}`);
    });
  }

  if (isMachine()) {
    printResult('post.bulk', outcomes, {
      total: request.posts.length,
      scheduled,
      awaitingApproval: awaiting,
      failed,
    });
  } else {
    print('');
    print([`${scheduled} scheduled`, ...(awaiting > 0 ? [`${awaiting} waiting for approval`] : []), `${failed} failed`].join(' · '));
    if (awaiting > 0) warn(BULK_APPROVAL_NOTE);
  }

  if (failed > 0) {
    throw new CliError(`${failed} of ${request.posts.length} posts failed to schedule.`, {
      exitCode: ExitCode.GENERIC,
    });
  }
}

const withContentOptions = (command: Command): Command =>
  command
    .option('-t, --text <text>', 'Post text, or "-" to read stdin')
    .option('-f, --file <path>', 'Markdown file with frontmatter, or "-" for stdin')
    .option('-P, --platform <platform>', 'Target platform, repeatable', collectPlatform, [])
    .option('--type <type>', `${CONTENT_TYPES.join(', ')}. DOCUMENT is LinkedIn only: one PDF, PPT, PPTX, DOC or DOCX`)
    .option('-m, --media <path|url>', 'Media to attach, repeatable', collect, [])
    .option('--alt <text>', 'Alt text for the image at the same position as --media, repeatable', collect, [])
    .option('--thumbnail <path|url>', 'Custom thumbnail for video posts')
    .option('--thumbnail-ms <ms>', 'Take the thumbnail from the video at this millisecond')
    .option('-s, --at <when>', 'When to publish: ISO 8601, "+2h" or "tomorrow 09:00"')
    .option('--timezone <tz>', 'IANA timezone stored with the post')
    .option('-a, --account <id>', 'Connected account id, repeatable', collect, [])
    .option('--page <id>', 'Facebook page id, repeatable', collect, [])
    .option('--text-for <PLATFORM=text>', 'Per-platform text, repeatable', collect, [])
    .option('--config <PLATFORM=json>', 'Per-platform config object, repeatable', collect, [])
    .option('--tiktok-privacy <level>', `TikTok privacy level (${TIKTOK_PRIVACY_LEVELS.join(', ')})`)
    .option('--ig-type <type>', `Instagram post type (${META_POST_TYPES.join(', ')})`)
    .option(
      '--ig-trial <graduation>',
      `Publish an Instagram video reel as a trial reel: MANUAL (you share it from the app) or SS_PERFORMANCE (Instagram shares it if it performs well)`
    )
    .option('--yt-title <title>', 'YouTube video title')
    .option('--yt-ai-generated', 'Disclose altered or synthetic content on the YouTube video, so YouTube shows its label')
    .option(
      '--yt-audio-language <tag>',
      "Language spoken in the YouTube video's original audio, as a BCP-47 tag such as en, pt-BR or es-419. Does not turn off automatic dubbing. none clears a saved language"
    )
    .option(
      '--yt-caption-url <url>',
      'SRT or VTT caption file for the YouTube video, as the public URL media upload returns. Needs --yt-caption-language. none clears a saved caption'
    )
    .option('--yt-caption-language <tag>', 'Language of the YouTube caption file, such as en or pt-BR')
    .option(
      '--yt-schedule-on-youtube',
      'Upload the YouTube video 48 hours before --at, at once when --at is closer, as a private video that YouTube publishes at --at, so you can set up Test & Compare in YouTube Studio first. Needs privacy public or unset, and no repeat'
    )
    .option(
      '--pinterest-board <id>',
      'Pinterest board id. Without it or --pinterest-board-name the pin goes to a board named AdaptlyPost. Find ids with: accounts pinterest-boards'
    )
    .option(
      '--pinterest-board-name <name>',
      'Pinterest board name, looked up on the account: an exact match first, then one ignoring case. Not with --pinterest-board'
    )
    .option(
      '--pinterest-board-section <id>',
      'Section id of the chosen Pinterest board. Needs --pinterest-board, --pinterest-board-name or a stored board. Without it the Pin goes on the board itself'
    )
    .option(
      '--pinterest-board-section-name <name>',
      'Name of a section of the chosen Pinterest board, max 180 characters, looked up when the post is saved: an exact match first, then one ignoring case. Not with --pinterest-board-section'
    )
    .option(
      '--pinterest-ai-generated',
      'Disclose that the Pin was made or modified with AI, so Pinterest shows its AI modified label. Image, video and carousel Pins'
    )
    .option(
      '--pinterest-ai-generated-person',
      'Disclose that the Pin shows a person generated with AI, so Pinterest gets its synthetic performer disclosure. Image, video and carousel Pins'
    )
    .option('--document-title <title>', 'LinkedIn document title, max 100 characters. Defaults to the file name; ignored for non-DOCUMENT posts')
    .option(
      '--li-reshare <urn|url>',
      'Reshare a LinkedIn post with the text as the commentary: a urn:li:share: or urn:li:ugcPost: URN, or a linkedin.com/feed/update/<urn> link. Media is not attached on LinkedIn'
    )
    .option(
      '--li-link <url>',
      `Destination URL for a LinkedIn link card, max ${LINK_CARD_MAX_LENGTH} characters. The text is posted as-is; the card shows the page's Open Graph title, description and image. TEXT posts with no media only; ignored with --li-reshare`
    )
    .option(
      '--x-quote <url|id>',
      "Quote one of the X account's own posts with the text as the commentary: a post link or its numeric id. Media is not attached on X"
    )
    .option('--x-ai-generated', 'Disclose that the X post contains AI-generated media, so X shows its made with AI label')
    .option(
      '--threads-ai-generated',
      'Disclose that the Threads post contains AI-generated content, so Threads shows its AI info label. Not on thread replies'
    )
    .option(
      '--threads-topic <topic>',
      `Topic of the Threads post, sent to Threads as topic_tag. Unlike a hashtag in the text, the word stays out of the post text. 1-${THREADS_TOPIC_TAG_MAX_LENGTH} characters, no periods (.) or ampersands (&). One topic per post; thread replies don't carry it`
    )
    .option(
      '--tumblr-tag <tag>',
      `Tumblr tag, repeatable, up to ${TUMBLR_TAGS_MAX}, each up to ${TUMBLR_TAG_MAX_LENGTH} characters and without commas. A leading # is dropped`,
      collect,
      []
    )
    .option('--tumblr-title <title>', `Heading shown above the media and the text of the Tumblr post, max ${TUMBLR_TITLE_MAX_LENGTH} characters`)
    .option('--tumblr-source-url <url>', `Source link of the Tumblr post, max ${TUMBLR_SOURCE_URL_MAX_LENGTH} characters`)
    .option(
      '--reddit-target <target>',
      `Where the Reddit post goes: ${REDDIT_POST_TARGETS.join(', ')}. Defaults to SUBREDDIT. PROFILE posts to the account's own profile, u/<username>, and ignores the subreddit and flair`
    )
    .option(
      '--reddit-subreddit <name>',
      'Subreddit the Reddit post goes to, without r/. Required for Reddit unless --reddit-target is PROFILE. Never u_<username>. Find them with: accounts reddit-subreddits'
    )
    .option('--reddit-title <title>', `Title of the Reddit post, max ${REDDIT_TITLE_MAX_LENGTH} characters. Required for Reddit`)
    .option(
      '--reddit-flair <flairId>',
      'Flair id of the subreddit. Needed where the subreddit requires a flair. Find ids with: accounts reddit-subreddits'
    )
    .option('--reddit-link <url>', `Public http or https link sent with the Reddit post, max ${REDDIT_LINK_MAX_LENGTH} characters`)
    .option('--reddit-nsfw', 'Mark the Reddit post NSFW')
    .option(
      '--snapchat-type <type>',
      `Snapchat post type: ${SNAPCHAT_POST_TYPES.join(', ')}. Defaults to STORY, a Public Story that carries no text. SPOTLIGHT needs a video and uses the text, up to 160 characters, as its description; Snapchat reviews it before it goes live`
    )
    .option(
      '--snapchat-duration <duration>',
      `How long a Snapchat story stays up: ${SNAPCHAT_STORY_DURATIONS.join(', ')}. Defaults to ONE_DAY. Ignored for a Spotlight`
    )
    .option(
      '--wordpress-title <title>',
      `WordPress post title, max ${WORDPRESS_TITLE_MAX_LENGTH} characters. Defaults to the first line of the text, cut to 100 characters`
    )
    .option('--wordpress-excerpt <text>', `Summary WordPress shows in post lists and feeds, max ${WORDPRESS_EXCERPT_MAX_LENGTH} characters`)
    .option(
      '--wordpress-category <id>',
      `WordPress category id, repeatable, up to ${WORDPRESS_CATEGORIES_MAX}. Without it the post goes to the site's default category. Find ids with: accounts wordpress-categories`,
      collect,
      []
    )
    .option(
      '--wordpress-tag <tag>',
      `WordPress tag name, repeatable, up to ${WORDPRESS_TAGS_MAX}, each up to ${WORDPRESS_TAG_MAX_LENGTH} characters. A tag the site lacks is created when the WordPress user may manage tags`,
      collect,
      []
    )
    .option(
      '--wordpress-status <status>',
      "What the site gets at the post's time: publish (default) publishes it live, draft leaves a WordPress draft to finish and publish there, pending submits it for review"
    )
    .option(
      '--first-comment <PLATFORM=text>',
      `Comment posted from the same account within about a minute of the post (about two minutes on YouTube), one flag per platform. Works on ${Object.entries(
        FIRST_COMMENT_MAX_LENGTH
      )
        .map(([platform, limit]) => `${platform} (${limit})`)
        .join(', ')}. A Threads account connected before 2026-11-28 needs one reconnect`,
      collect,
      []
    )
    .option(
      '--first-comment-delay <PLATFORM=minutes>',
      `Minutes after PLATFORM publishes to post its --first-comment, from 0 to ${FIRST_COMMENT_MAX_DELAY_MINUTES} (7 days), one flag per platform. The comment goes out within about a minute of that time. Omitted or 0 means no delay. Once the post is published the delay cannot be changed`,
      collect,
      []
    )
    .option(
      '--first-comment-media <PLATFORM=path|url>',
      `Image for PLATFORM's --first-comment, one per flag, repeatable: ${Object.entries(FIRST_COMMENT_MAX_IMAGES)
        .map(([platform, limit]) => `${platform} (${limit})`)
        .join(', ')}. Instagram and YouTube comments take none. JPEG, PNG or WebP files are uploaded first; a GIF must be an https URL`,
      collect,
      []
    )
    .option(
      '--thread-reply <PLATFORM=text>',
      `One reply of a thread, repeatable: each flag adds the next reply on PLATFORM, posted from the same account under the one before. Everything after the first = is the text, commas included; PLATFORM= alone makes a reply that only carries images. ${THREAD_PLATFORMS.map((platform) => `${platform} (${THREAD_REPLY_USUAL_LENGTH[platform]})`).join(', ')}, up to ${THREAD_MAX_REPLIES} replies. Not on a platform that has --first-comment. On update the threads you pass replace every stored thread`,
      collect,
      []
    )
    .option(
      '--thread-media <PLATFORM:N=path|url>',
      `Image for reply N of PLATFORM's --thread-reply flags, counted from 1, repeatable, up to ${THREAD_REPLY_MAX_IMAGES} per reply, as in --thread-media "X:2=./chart.png". JPEG, PNG or WebP files are uploaded first; a GIF must be an https URL`,
      collect,
      []
    )
    .option(
      '--thumbnail-for <PLATFORM=url>',
      'Video thumbnail image for one platform, repeatable. YOUTUBE, FACEBOOK, LINKEDIN, INSTAGRAM, PINTEREST, TELEGRAM',
      collect,
      []
    )
    .option(
      '--thumbnail-ms-for <PLATFORM=ms>',
      "Video frame to use as one platform's thumbnail, repeatable. YOUTUBE, FACEBOOK, LINKEDIN, INSTAGRAM, PINTEREST, TELEGRAM, TIKTOK",
      collect,
      []
    )
    .option(
      '--media-for <PLATFORM=path|url>',
      'Media for one platform in place of --media, one file per flag, repeatable, in order, as in --media-for "TIKTOK=./short.mp4". Local files are uploaded first. It must fit --type: one video, image or document, or two or more items for a CAROUSEL. That platform skips --thumbnail and --thumbnail-ms, so give it --thumbnail-for or --thumbnail-ms-for',
      collect,
      []
    )
    .option(
      '--alt-for <PLATFORM=text>',
      'Alt text for the --media-for file of PLATFORM at the same position, one text per flag, repeatable. Everything after the first = is the text, commas included, and "PLATFORM=" skips a file',
      collect,
      []
    )
    .option(
      '--aspect-ratio <PLATFORM=ratio>',
      'Reframe the images on one platform, repeatable: SQUARE, PORTRAIT, VERTICAL or LANDSCAPE. INSTAGRAM (no VERTICAL) and TIKTOK',
      collect,
      []
    )
    .option(
      '--fit <PLATFORM=fit>',
      'How --aspect-ratio reframes on that platform: CROP (default, cut from the center) or PAD (keep the whole image)',
      collect,
      []
    )
    .option('--ig-share-to-story', 'Also publish the Instagram media as a story next to the feed post or reel')
    .option('--ig-collaborator <username>', 'Invite an Instagram account as a collaborator, repeatable, up to 3', collect, [])
    .option(
      '--ig-user-tag <username[:x,y]>',
      'Tag an Instagram account, repeatable, up to 20. x and y run from 0 to 1 from the top-left corner: needed on a feed image, optional on a story, ignored on a video. One image or video only; carousels are refused',
      collect,
      []
    )
    .option('--ig-ai-generated', 'Disclose that the Instagram post was made or edited with AI, so Instagram shows its AI info label')
    .option('--ig-audio <audioId>', 'Add music or an original sound to an Instagram reel. Find ids with: accounts instagram-audio')
    .option('--ig-audio-title <title>', 'Track title stored with --ig-audio, for display only')
    .option('--ig-audio-artist <artist>', 'Artist stored with --ig-audio, for display only')
    .option('--ig-audio-volume <1-100>', 'Volume of the added audio. Defaults to 100')
    .option('--ig-video-volume <1-100>', "Volume of the reel's own sound. Defaults to 100")
    .option('--fb-share-to-story', 'Also publish the Facebook media as a story next to the feed post or reel')
    .option(
      '--fb-ai-generated',
      'Disclose that the Facebook post was made or edited with AI, so Facebook shows its AI info label. Video posts, and image and carousel posts that are not stories. Text posts and photo stories are refused'
    )
    .option(
      '--fb-text-background <presetId>',
      'Facebook colored text background id, for example 106018623298955. TEXT posts up to 130 characters, no media'
    )
    .option(
      '--fb-link <url>',
      `Destination URL for a Facebook link card, max ${LINK_CARD_MAX_LENGTH} characters. The text is posted as-is; the card shows the page's Open Graph image, title and description. TEXT posts with no media only; replaces --fb-text-background`
    )
    .option(
      '--fb-layout <layout>',
      'Facebook image layout: grid (the default, a photo grid) or carousel (swipeable cards, each opening its own link)'
    )
    .option(
      '--fb-card <link|title|description>',
      `Facebook carousel card, repeatable, one per image in media order, up to ${FACEBOOK_CAROUSEL_CARDS_MAX}. Fields are split on |; title and description are optional. Implies --fb-layout carousel`,
      collect,
      []
    )
    .option(
      '--x-keep-links',
      'Keep links in the X text clickable, on any plan. A post or reply that keeps a link costs 20 credits; a plain X post is free (2 credits on a lifetime deal)'
    )
    .option('--no-x-keep-links', 'Break links in the X text again (the default)')
    .option(
      '--label <labelId>',
      'Label to put on the post, repeatable, one id per flag, up to 10. On update they replace the stored labels. Find ids with: labels list',
      collectLabel,
      []
    )
    .option(
      '--publish-manually <accountId>',
      "Account of the post you post to yourself instead of AdaptlyPost, repeatable. It waits as AWAITING_MANUAL at the post's time; then run post mark-posted. On update it needs --platform",
      collect,
      []
    )
    .option('--gbp-topic <type>', `Google Business Profile post type: ${GOOGLE_BUSINESS_TOPIC_TYPES.join(', ')}. Defaults to STANDARD (an update)`)
    .option('--gbp-cta <type>', `Google Business Profile button: ${GOOGLE_BUSINESS_CALL_TO_ACTION_TYPES.join(', ')}`)
    .option('--gbp-cta-url <url>', 'Link for the --gbp-cta button. Every button except CALL needs one')
    .option('--gbp-event-title <title>', 'Event or offer title. EVENT and OFFER need it')
    .option('--gbp-event-start <date>', "Event or offer start, YYYY-MM-DD or YYYY-MM-DDTHH:mm in the business's local time")
    .option('--gbp-event-end <date>', "Event or offer end, YYYY-MM-DD or YYYY-MM-DDTHH:mm in the business's local time")
    .option('--gbp-coupon <code>', 'Coupon code for an OFFER')
    .option('--gbp-redeem-url <url>', 'Where to redeem an OFFER')
    .option('--gbp-terms <text>', 'Terms and conditions of an OFFER');

export function registerPostCommands(program: Command): void {
  const post = program.command('post').description('Create, schedule and inspect posts');

  post
    .command('list')
    .alias('ls')
    .description('List posts in this workspace')
    .option('--limit <n>', 'Posts per page, 1 to 100')
    .option('--offset <n>', 'Posts to skip')
    .option('--all', 'Page until the server runs out')
    .option('--status <status>', 'Filter by status, repeatable', collect, [])
    .option('--platform <platform>', 'Filter by platform, repeatable', collectPlatform, [])
    .option('--label <labelId>', 'Only posts carrying any of these labels, repeatable, one id per flag', collectLabel, [])
    .option('--from <date>', 'Lower bound on scheduledAt')
    .option('--to <date>', 'Upper bound on scheduledAt')
    .option('--sort <order>', 'NEWEST or OLDEST', 'NEWEST')
    .action(async (_options: ListOptions, command: Command) => {
      await runList(command.optsWithGlobals() as ListOptions);
    });

  post
    .command('view <id>')
    .alias('get')
    .description('Show one post with its per-platform targets')
    .action(async (id: string, _options: GlobalOptions, command: Command) => {
      await runView(id, command.optsWithGlobals() as GlobalOptions);
    });

  withContentOptions(post.command('create'))
    .description('Create a post from flags, a markdown file or stdin')
    .option('--draft', 'Save as a draft instead of scheduling')
    .option(
      '--repeat <frequency>',
      `Repeat the post: ${RECURRENCE_FREQUENCIES.join(', ')}. Needs --at, which sets the first post and its time of day`
    )
    .option('--every <n>', `Repeat every n days, weeks, months or years, 1 to ${RECURRENCE_MAX_INTERVAL}. Defaults to 1`)
    .option('--on <weekday>', 'Weekday for a WEEKLY repeat, repeatable. The weekday of --at is always included', collectWeekday, [])
    .option('--until <YYYY-MM-DD>', 'Last day a post of the series may go out. Cannot be combined with --count')
    .option(
      '--count <n>',
      `Total posts in the series, ${RECURRENCE_MIN_OCCURRENCES} to ${RECURRENCE_MAX_OCCURRENCES}. Cannot be combined with --until`
    )
    .option('--queue <queueId>', 'Schedule for the next free time of this posting queue instead of --at. Find ids with: queues list')
    .option(
      '--queue-position <position>',
      `${POSTING_QUEUE_POSITIONS.join(' or ')}: NEXT_FREE (default) takes the next free time, FIRST takes the top slot and moves the queued posts down`
    )
    .option('--watch', 'Follow the post until every platform is done')
    .option('--timeout <duration>', 'How long --watch waits', '30m')
    .option(
      '--dry-run',
      'Check the post with the server without creating it. Exits 5 when it would be refused. Local media is uploaded so it can be checked'
    )
    .option('--print-body', 'Print the request body and exit without contacting the server')
    .action(async (_options: CreateOptions, command: Command) => {
      await runCreate(command.optsWithGlobals() as CreateOptions);
    });

  withContentOptions(post.command('update <id>'))
    .description('Update a draft or scheduled post. A scheduled post cannot move into the past')
    .option('--clear-threads', 'Remove every thread from the post')
    .option('--clear-platform-media', "Remove every platform's own media, so each platform uses the post media again")
    .option('--clear-labels', 'Remove every label from the post')
    .option('--dry-run', 'Print the request body and exit')
    .option('--print-body', 'Print the request body and exit')
    .action(async (id: string, _options: UpdateOptions, command: Command) => {
      await runUpdate(id, command.optsWithGlobals() as UpdateOptions);
    });

  post
    .command('delete <id>')
    .alias('rm')
    .description('Delete a post')
    .action(async (id: string, _options: GlobalOptions, command: Command) => {
      await runDelete(id, command.optsWithGlobals() as GlobalOptions);
    });

  post
    .command('publish <id>')
    .description(
      'Publish or schedule a draft. Without --at or --now, a draft with a planned date in the future is scheduled for that date, any other draft publishes now'
    )
    .option('-s, --at <when>', 'Schedule for this time instead of the planned date')
    .option('--now', 'Publish now, even when the draft has a planned date')
    .option('--queue <queueId>', 'Schedule for the next free time of this posting queue instead of --at or --now. Find ids with: queues list')
    .option(
      '--queue-position <position>',
      `${POSTING_QUEUE_POSITIONS.join(' or ')}: NEXT_FREE (default) takes the next free time, FIRST takes the top slot and moves the queued posts down`
    )
    .option('--timezone <tz>', 'IANA timezone stored with the post')
    .action(async (id: string, _options: PublishOptions, command: Command) => {
      await runPublish(id, command.optsWithGlobals() as PublishOptions);
    });

  post
    .command('unschedule <id>')
    .description('Turn a scheduled post back into an undated draft')
    .action(async (id: string) => {
      await runUnschedule(id);
    });

  post
    .command('labels <id>')
    .description('Replace the labels of a post in any status, published ones included. Labels stay in AdaptlyPost and never reach a platform')
    .option('--label <labelId>', 'Label id from labels list, repeatable. Replaces every stored label', collectLabel, [])
    .option('--clear-labels', 'Remove every label from the post')
    .action(async (id: string, options: SetLabelsOptions) => {
      await runSetLabels(id, options);
    });

  post
    .command('mark-posted <postId> <platformId>')
    .description(
      'Mark a platform entry you post yourself (a manual channel or a --publish-manually account) as published, once it is live. Take the platform id from post results'
    )
    .option('--url <url>', "Link of the live post, kept as the entry's post URL")
    .action(async (postId: string, platformId: string, options: MarkPostedOptions) => {
      await runMarkPosted(postId, platformId, options);
    });

  post
    .command('edit-live <postId> <platformId>')
    .description(
      'Change the text of a live post on the platform itself. AdaptlyPost stores the new text only once the platform accepts it. Media never changes. Take the platform id and its EDITABLE fields from post results'
    )
    .option('-t, --text <text>', 'New caption, message or description, or "-" to read stdin. It must fit the platform\'s length limit')
    .option('--text-file <path>', 'Read the new text from a file, or "-" for stdin')
    .option('--title <title>', 'New title, 1 to 100 characters. YouTube and Pinterest only')
    .option('--tag <tag>', 'New YouTube tag, repeatable, up to 20. Replaces every stored tag', collect, [])
    .action(async (postId: string, platformId: string, _options: EditLiveOptions, command: Command) => {
      await runEditLive(postId, platformId, command.optsWithGlobals() as EditLiveOptions);
    });

  post
    .command('results <id>')
    .description('Per-platform publishing outcomes')
    .action(async (id: string, _options: GlobalOptions, command: Command) => {
      await runResults(id, command.optsWithGlobals() as GlobalOptions);
    });

  post
    .command('retry <id>')
    .description('Re-queue the platforms that failed; with no flags every FAILED platform is retried')
    .option('--platform-id <id>', 'Failed platform id from `post results`, repeatable', collect, [])
    .option('-P, --platform <platform>', 'Retry every failed entry of this platform, repeatable', collectPlatform, [])
    .option('--failed', 'Resolve the FAILED platform ids locally before sending')
    .action(async (id: string, _options: RetryOptions, command: Command) => {
      await runRetry(id, command.optsWithGlobals() as RetryOptions);
    });

  post
    .command('bulk')
    .description('Schedule many posts from a CSV, a JSON body or a directory')
    .option('--csv <path>', 'CSV file, or "-" for stdin')
    .option('--json-file <path>', 'A raw bulk schedule request body')
    .option('--dir <path>', 'Directory of markdown files')
    .option('-P, --platform <platform>', 'Batch platform, repeatable', collectPlatform, [])
    .option('-a, --account <id>', 'Batch account id, manual channels included, repeatable', collect, [])
    .option(
      '--queue <queueId>',
      'Give every post the next free times of this posting queue, so scheduledAt and at can be left out. Find ids with: queues list'
    )
    .option(
      '--queue-position <position>',
      `${POSTING_QUEUE_POSITIONS.join(' or ')}: NEXT_FREE (default) takes the next free times, FIRST puts the batch at the top and moves the queued posts down`
    )
    .option(
      '--publish-manually <accountId>',
      'Batch account you post to yourself instead of AdaptlyPost, repeatable. Pass it to --account too',
      collect,
      []
    )
    .option('--timezone <tz>', 'IANA timezone stored with every post')
    .option(
      '--dry-run',
      'Check every post with the server without scheduling any. Exits 5 when one would be refused. Local media is uploaded so it can be checked'
    )
    .option('--print-body', 'Print the request bodies and exit without contacting the server')
    .action(async (_options: BulkOptions, command: Command) => {
      await runBulk(command.optsWithGlobals() as BulkOptions);
    });

  post
    .command('watch <id>')
    .description('Follow a post until every platform is published or failed')
    .option('--timeout <duration>', 'Give up after this long', '30m')
    .option('--timezone <tz>', 'Timezone for the printed times')
    .action(async (id: string, _options: WatchOptions, command: Command) => {
      await runWatch(id, command.optsWithGlobals() as WatchOptions);
    });
}
