import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, resolve as resolvePath } from 'node:path';

import { createUploadUrls } from '../api/client.js';
import {
  ASPECT_RATIOS_BY_PLATFORM,
  CONTENT_TYPES,
  FACEBOOK_CAROUSEL_CARDS_MAX,
  FACEBOOK_IMAGE_LAYOUTS,
  FIRST_COMMENT_MAX_DELAY_MINUTES,
  FIRST_COMMENT_MAX_IMAGES,
  FIRST_COMMENT_MAX_LENGTH,
  GOOGLE_BUSINESS_CALL_TO_ACTION_TYPES,
  GOOGLE_BUSINESS_TOPIC_TYPES,
  INSTAGRAM_AUDIO_VOLUME_MAX,
  INSTAGRAM_AUDIO_VOLUME_MIN,
  INSTAGRAM_COLLABORATORS_MAX,
  INSTAGRAM_USER_TAGS_MAX,
  LINK_CARD_MAX_LENGTH,
  MEDIA_ALT_TEXT_MAX_LENGTH,
  MEDIA_ASPECT_RATIOS,
  MEDIA_ASPECT_RATIO_FITS,
  PINTEREST_BOARD_NAME_MAX_LENGTH,
  PLATFORM_TYPES,
  POSTING_QUEUE_POSITIONS,
  RECURRENCE_FREQUENCIES,
  REDDIT_LINK_MAX_LENGTH,
  REDDIT_POST_TARGETS,
  REDDIT_SUBREDDIT_PATTERN,
  REDDIT_TITLE_MAX_LENGTH,
  SNAPCHAT_POST_TYPES,
  SNAPCHAT_STORY_DURATIONS,
  THREAD_MAX_REPLIES,
  THREAD_PLATFORMS,
  THREAD_REPLY_MAX_IMAGES,
  THREAD_REPLY_MAX_LENGTH,
  THREADS_TOPIC_TAG_FORBIDDEN,
  THREADS_TOPIC_TAG_MAX_LENGTH,
  THUMBNAIL_KIND_BY_PLATFORM,
  TUMBLR_SOURCE_URL_MAX_LENGTH,
  TUMBLR_TAGS_MAX,
  TUMBLR_TAG_MAX_LENGTH,
  TUMBLR_TITLE_MAX_LENGTH,
  WORDPRESS_CATEGORIES_MAX,
  WORDPRESS_EXCERPT_MAX_LENGTH,
  WORDPRESS_POST_STATUSES,
  WORDPRESS_TAGS_MAX,
  WORDPRESS_TAG_MAX_LENGTH,
  WORDPRESS_TITLE_MAX_LENGTH,
  YOUTUBE_AUDIO_LANGUAGE_MAX_LENGTH,
  YOUTUBE_AUDIO_LANGUAGE_PATTERN,
  WEEKDAYS,
  type ContentType,
  type CreatePostRequest,
  type MediaAspectRatio,
  type MediaAspectRatioFit,
  type PinterestBoard,
  type PlatformExtras,
  type PlatformFirstComment,
  type PlatformMedia,
  type PlatformText,
  type PlatformThreadReplies,
  type PlatformType,
  type PostingQueuePosition,
  type PostTargets,
  type Recurrence,
  type RecurrenceFrequency,
  type RedditPostTarget,
  type SnapchatPostType,
  type SnapchatStoryDuration,
  type SocialAccount,
  type UpdatePostRequest,
  type UploadMimeType,
  type Weekday,
  type WordPressPostStatus,
} from '../api/types.js';
import { CliError, ExitCode, formatDate, type ExitCodeValue } from '../core/index.js';
import {
  SNIFF_BYTES,
  guessMimeType,
  isDocumentMimeType,
  isImageOrVideoReference,
  maxBytesFor,
  sniffMimeType,
  unsupportedMediaHint,
  uploadFileName,
} from './media-kind.js';

export { MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, sniffMimeType } from './media-kind.js';

export type FrontmatterValue = string | number | boolean | null | FrontmatterValue[] | FrontmatterMap;

export interface FrontmatterMap {
  [key: string]: FrontmatterValue;
}

export interface Frontmatter {
  data: FrontmatterMap;
  body: string;
}

export interface RecurrenceInput {
  frequency?: RecurrenceFrequency;
  interval?: number;
  weekdays?: Weekday[];
  endsOn?: string;
  maxOccurrences?: number;
}

export interface PostInput {
  text?: string;
  platforms?: PlatformType[];
  accounts?: string[];
  contentType?: ContentType;
  at?: string;
  timezone?: string;
  media?: string[];
  alt?: string[];
  thumbnail?: string;
  thumbnailMs?: number;
  draft?: boolean;
  platformTexts?: Partial<Record<PlatformType, string>>;
  platformConfigs?: Partial<Record<PlatformType, Record<string, FrontmatterValue>>>;
  firstComments?: Partial<Record<PlatformType, string>>;
  firstCommentDelays?: Partial<Record<PlatformType, number>>;
  firstCommentMedia?: Partial<Record<PlatformType, string[]>>;
  threadReplies?: Partial<Record<PlatformType, ThreadReplyInput[]>>;
  platformThumbnails?: Partial<Record<PlatformType, ThumbnailInput>>;
  platformAspectRatios?: Partial<Record<PlatformType, AspectRatioInput>>;
  platformMedia?: Partial<Record<PlatformType, PlatformMediaInput>>;
  twitterKeepLinks?: boolean;
  labels?: string[];
  queueId?: string;
  queuePosition?: PostingQueuePosition;
  publishManually?: string[];
  recurrence?: RecurrenceInput;
}

export interface ThreadReplyInput {
  text: string;
  media: string[];
}

export interface ThumbnailInput {
  thumbnailUrl?: string;
  thumbnailTimestampMs?: number;
}

export interface AspectRatioInput {
  aspectRatio?: MediaAspectRatio;
  fit?: MediaAspectRatioFit;
}

export interface PlatformMediaInput {
  media?: string[];
  alt?: string[];
}

export const CONNECTION_FIELD: Record<PlatformType, keyof PostTargets> = {
  FACEBOOK: 'pageIds',
  INSTAGRAM: 'instagramConnectionIds',
  THREADS: 'threadsConnectionIds',
  TIKTOK: 'tiktokConnectionIds',
  TWITTER: 'twitterConnectionIds',
  BLUESKY: 'blueskyConnectionIds',
  MASTODON: 'mastodonConnectionIds',
  LINKEDIN: 'linkedinConnectionIds',
  PINTEREST: 'pinterestConnectionIds',
  YOUTUBE: 'youtubeConnectionIds',
  TELEGRAM: 'telegramConnectionIds',
  TUMBLR: 'tumblrConnectionIds',
  WORDPRESS: 'wordpressConnectionIds',
  GOOGLE_BUSINESS: 'googleBusinessConnectionIds',
  REDDIT: 'redditConnectionIds',
  SNAPCHAT: 'snapchatConnectionIds',
  DISCORD: 'discordConnectionIds',
  MANUAL: 'manualChannelIds',
};

export const CONFIG_FIELD: Partial<Record<PlatformType, keyof PostTargets>> = {
  FACEBOOK: 'facebookConfigs',
  INSTAGRAM: 'instagramConfigs',
  TIKTOK: 'tiktokConfigs',
  PINTEREST: 'pinterestConfigs',
  YOUTUBE: 'youtubeConfigs',
  LINKEDIN: 'linkedinConfigs',
  TWITTER: 'twitterConfigs',
  THREADS: 'threadsConfigs',
  TUMBLR: 'tumblrConfigs',
  WORDPRESS: 'wordpressConfigs',
  GOOGLE_BUSINESS: 'googleBusinessConfigs',
  REDDIT: 'redditConfigs',
  SNAPCHAT: 'snapchatConfigs',
};

export const CONFIG_KEYS: Partial<Record<PlatformType, readonly string[]>> = {
  FACEBOOK: ['postType', 'shareToStory', 'videoTitle', 'textFormatPresetId', 'imageLayout', 'carouselCards', 'aiGenerated', 'link'],
  INSTAGRAM: ['postType', 'shareToStory', 'trialGraduation', 'collaborators', 'userTags', 'aiGenerated', 'audio'],
  TIKTOK: [
    'privacyLevel',
    'title',
    'caption',
    'allowComments',
    'allowDuet',
    'allowStitch',
    'sendAsDraft',
    'aiGenerated',
    'brandedContent',
    'brandedContentOwnBrand',
    'autoAddMusic',
  ],
  PINTEREST: ['boardId', 'boardName', 'boardSectionId', 'boardSectionName', 'title', 'link', 'aiGenerated', 'aiGeneratedPerson'],
  YOUTUBE: [
    'postType',
    'videoTitle',
    'tags',
    'privacyStatus',
    'license',
    'notifySubscribers',
    'allowEmbedding',
    'madeForKids',
    'aiGenerated',
    'categoryId',
    'playlistId',
    'defaultAudioLanguage',
    'captionUrl',
    'captionLanguage',
    'scheduleOnYouTube',
  ],
  LINKEDIN: ['documentTitle', 'reshareOf', 'link'],
  TWITTER: ['quoteOf', 'aiGenerated'],
  THREADS: ['aiGenerated', 'topicTag'],
  TUMBLR: ['tags', 'title', 'sourceUrl'],
  WORDPRESS: ['title', 'excerpt', 'categoryIds', 'tags', 'status'],
  REDDIT: ['target', 'subreddit', 'title', 'flairId', 'link', 'nsfw'],
  SNAPCHAT: ['postType', 'storyDuration'],
  GOOGLE_BUSINESS: [
    'topicType',
    'callToActionType',
    'callToActionUrl',
    'eventTitle',
    'eventStart',
    'eventEnd',
    'offerCouponCode',
    'offerRedeemUrl',
    'offerTerms',
  ],
};

const INSTAGRAM_AUDIO_KEYS = ['audioId', 'title', 'artist', 'audioVolume', 'videoVolume'] as const;
const INSTAGRAM_USER_TAG_KEYS = ['username', 'x', 'y'] as const;
const FACEBOOK_CARD_KEYS = ['link', 'title', 'description'] as const;

const squash = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost);
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function closestConfigKey(key: string, known: readonly string[]): string | undefined {
  const target = squash(key);
  const exact = known.find((candidate) => squash(candidate) === target);
  if (exact) return exact;
  let best: { key: string; distance: number } | undefined;
  for (const candidate of known) {
    const distance = editDistance(target, squash(candidate));
    if (distance <= 2 && (!best || distance < best.distance)) best = { key: candidate, distance };
  }
  if (best) return best.key;
  if (target.length < 4) return undefined;
  return known.find((candidate) => squash(candidate).includes(target) || target.includes(squash(candidate)));
}

/** The API drops config keys it does not know without a word, so refuse them here. */
export function assertConfigKeys(platform: PlatformType, config: object, context = ''): void {
  const known = CONFIG_KEYS[platform];
  if (!known) return;

  const idField = platform === 'FACEBOOK' ? 'pageId' : 'connectionId';

  for (const key of Object.keys(config)) {
    if (known.includes(key)) continue;

    if (key === idField) {
      throw new CliError(`${context}${platform} config key "${key}" is filled in from the account; leave it out.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Pick the account with --account <id> instead',
      });
    }

    const suggestion = closestConfigKey(key, known);
    throw new CliError(`${context}Unknown ${platform} config key "${key}".${suggestion ? ` Did you mean "${suggestion}"?` : ''}`, {
      exitCode: ExitCode.VALIDATION,
      hint: `${platform} config keys: ${known.join(', ')}`,
    });
  }
}

export const MAX_DOCUMENT_TITLE_LENGTH = 100;
export const RECURRENCE_MAX_INTERVAL = 30;
export const RECURRENCE_MIN_OCCURRENCES = 2;
export const RECURRENCE_MAX_OCCURRENCES = 365;

const PLATFORM_ALIASES: Record<string, PlatformType> = {
  x: 'TWITTER',
  fb: 'FACEBOOK',
  ig: 'INSTAGRAM',
  li: 'LINKEDIN',
  yt: 'YOUTUBE',
  tt: 'TIKTOK',
  tg: 'TELEGRAM',
  tb: 'TUMBLR',
  wp: 'WORDPRESS',
  gbp: 'GOOGLE_BUSINESS',
  googlebusiness: 'GOOGLE_BUSINESS',
  'google-business': 'GOOGLE_BUSINESS',
};

const SCALAR_KEYS = new Map<string, keyof PostInput | keyof RecurrenceInput | 'documentTitle'>([
  ['keeplinks', 'twitterKeepLinks'],
  ['twitterkeeplinks', 'twitterKeepLinks'],
  ['labels', 'labels'],
  ['label', 'labels'],
  ['labelids', 'labels'],
  ['queue', 'queueId'],
  ['queueid', 'queueId'],
  ['queueposition', 'queuePosition'],
  ['publishmanually', 'publishManually'],
  ['publishmanuallyaccountids', 'publishManually'],
  ['text', 'text'],
  ['platforms', 'platforms'],
  ['platform', 'platforms'],
  ['accounts', 'accounts'],
  ['account', 'accounts'],
  ['connections', 'accounts'],
  ['pages', 'accounts'],
  ['page', 'accounts'],
  ['type', 'contentType'],
  ['contenttype', 'contentType'],
  ['at', 'at'],
  ['schedule', 'at'],
  ['scheduledat', 'at'],
  ['timezone', 'timezone'],
  ['tz', 'timezone'],
  ['media', 'media'],
  ['mediaurls', 'media'],
  ['alt', 'alt'],
  ['alts', 'alt'],
  ['alttext', 'alt'],
  ['alttexts', 'alt'],
  ['mediaalttexts', 'alt'],
  ['thumbnail', 'thumbnail'],
  ['thumbnailurl', 'thumbnail'],
  ['thumbnailms', 'thumbnailMs'],
  ['thumbnailtimestampms', 'thumbnailMs'],
  ['draft', 'draft'],
  ['saveasdraft', 'draft'],
  ['documenttitle', 'documentTitle'],
  ['document-title', 'documentTitle'],
  ['document_title', 'documentTitle'],
  ['linkedindocumenttitle', 'documentTitle'],
  ['repeat', 'frequency'],
  ['frequency', 'frequency'],
  ['every', 'interval'],
  ['interval', 'interval'],
  ['on', 'weekdays'],
  ['weekdays', 'weekdays'],
  ['until', 'endsOn'],
  ['endson', 'endsOn'],
  ['count', 'maxOccurrences'],
  ['maxoccurrences', 'maxOccurrences'],
]);

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const KEY_LINE = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/;
const LIST_ITEM_KEY = /^[A-Za-z0-9_.-]+\s*:(\s|$)/;
const BLOCK_LIST_KEYS: readonly string[] = ['carouselCards', 'userTags'];
const THREAD_KEYS: readonly string[] = ['thread', 'threadreplies', 'replies'];
const THREAD_ITEM_KEY = /^(text|media|mediaurls|images)\s*:(\s|$)/i;
const BLOCK_SCALAR_STYLES: readonly string[] = ['|', '|-', '>', '>-'];

export function normalizePlatformName(value: string): PlatformType {
  const raw = value.trim();
  const alias = PLATFORM_ALIASES[raw.toLowerCase()];
  const platform = alias ?? (raw.toUpperCase() as PlatformType);

  if (!(PLATFORM_TYPES as readonly string[]).includes(platform)) {
    throw new CliError(`Unknown platform "${value}". Expected one of: ${PLATFORM_TYPES.join(', ')}.`, { exitCode: ExitCode.USAGE });
  }

  return platform;
}

export function normalizeContentType(value: string): ContentType {
  const contentType = value.trim().toUpperCase() as ContentType;

  if (!(CONTENT_TYPES as readonly string[]).includes(contentType)) {
    throw new CliError(`Unknown content type "${value}". Expected one of: ${CONTENT_TYPES.join(', ')}.`, { exitCode: ExitCode.USAGE });
  }

  return contentType;
}

export function normalizeFrequency(value: string): RecurrenceFrequency {
  const frequency = value.trim().toUpperCase() as RecurrenceFrequency;

  if (!(RECURRENCE_FREQUENCIES as readonly string[]).includes(frequency)) {
    throw new CliError(`Unknown repeat frequency "${value}". Expected one of: ${RECURRENCE_FREQUENCIES.join(', ')}.`, { exitCode: ExitCode.USAGE });
  }

  return frequency;
}

export function normalizeWeekday(value: string): Weekday {
  const raw = value.trim().toUpperCase();
  const weekday = WEEKDAYS.find((day) => day === raw || (raw.length === 3 && day.startsWith(raw)));

  if (!weekday) {
    throw new CliError(`Unknown weekday "${value}". Expected one of: ${WEEKDAYS.join(', ')}, or their first three letters.`, {
      exitCode: ExitCode.USAGE,
    });
  }

  return weekday;
}

function pickEnum<T extends string>(value: string, allowed: readonly T[], label: string, exitCode: ExitCodeValue): T {
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  const match = allowed.find((candidate) => candidate.toUpperCase() === normalized);
  if (!match) {
    throw new CliError(`Unknown ${label} "${value}". Expected one of: ${allowed.join(', ')}.`, { exitCode });
  }
  return match;
}

export const normalizeAspectRatio = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): MediaAspectRatio =>
  pickEnum(value, MEDIA_ASPECT_RATIOS, 'aspect ratio', exitCode);

export const normalizeWordPressStatus = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): WordPressPostStatus =>
  pickEnum(value, WORDPRESS_POST_STATUSES, 'WordPress status', exitCode);

export const normalizeQueuePosition = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): PostingQueuePosition =>
  pickEnum(value, POSTING_QUEUE_POSITIONS, 'queue position', exitCode);

export const normalizeRedditPostTarget = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): RedditPostTarget =>
  pickEnum(value, REDDIT_POST_TARGETS, 'Reddit target', exitCode);

export const normalizeSnapchatPostType = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): SnapchatPostType =>
  pickEnum(value, SNAPCHAT_POST_TYPES, 'Snapchat post type', exitCode);

export const normalizeSnapchatStoryDuration = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): SnapchatStoryDuration =>
  pickEnum(value, SNAPCHAT_STORY_DURATIONS, 'Snapchat story duration', exitCode);

export const normalizeAspectRatioFit = (value: string, exitCode: ExitCodeValue = ExitCode.USAGE): MediaAspectRatioFit =>
  pickEnum(value, MEDIA_ASPECT_RATIO_FITS, 'fit', exitCode);

export function assertWholeNumberInRange(value: number, label: string, min: number, max: number, exitCode: ExitCodeValue): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CliError(`${label} must be a whole number from ${min} to ${max}.`, { exitCode });
  }
  return value;
}

export function assertCalendarDate(value: string, label: string, exitCode: ExitCodeValue): string {
  const match = CALENDAR_DATE.exec(value.trim());
  const [, year, month, day] = match ?? [];
  const date = match ? new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))) : undefined;

  if (!date || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) {
    throw new CliError(`${label} must be a date written as YYYY-MM-DD, got "${value}".`, { exitCode });
  }

  return value.trim();
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

const isBlank = (line: string): boolean => line.trim() === '' || line.trim().startsWith('#');

function splitInline(body: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  let depth = 0;

  for (const char of body) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '[') depth += 1;
    if (char === ']') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }

  if (current.trim() !== '' || parts.length > 0) parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

function stripComment(raw: string): string {
  let quote: string | null = null;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '#' && (index === 0 || raw[index - 1] === ' ')) {
      return raw.slice(0, index);
    }
  }

  return raw;
}

function unquote(raw: string): string {
  const quote = raw[0];
  const inner = raw.slice(1, -1);

  if (quote === "'") return inner.replace(/''/g, "'");

  return inner.replace(/\\(["\\ntr])/g, (_match, escaped: string) => {
    if (escaped === 'n') return '\n';
    if (escaped === 't') return '\t';
    if (escaped === 'r') return '\r';
    return escaped;
  });
}

export function parseScalar(raw: string): FrontmatterValue {
  const value = stripComment(raw).trim();

  if (value === '') return null;

  if ((value.startsWith('"') && value.endsWith('"') && value.length > 1) || (value.startsWith("'") && value.endsWith("'") && value.length > 1)) {
    return unquote(value);
  }

  if (value.startsWith('[') && value.endsWith(']')) {
    return splitInline(value.slice(1, -1)).map((item) => parseScalar(item));
  }

  const lower = value.toLowerCase();
  if (lower === 'true' || lower === 'yes' || lower === 'on') return true;
  if (lower === 'false' || lower === 'no' || lower === 'off') return false;
  if (lower === 'null' || lower === '~') return null;

  if (ISO_DATE.test(value)) return value;
  if (NUMBER.test(value)) return Number(value);

  return value;
}

function parseBlockScalar(lines: string[], start: number, style: string): { value: string; next: number } {
  const collected: string[] = [];
  let index = start;
  let baseIndent: number | null = null;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      collected.push('');
      index += 1;
      continue;
    }
    const indent = indentOf(line);
    if (baseIndent === null) baseIndent = indent;
    if (indent < baseIndent) break;
    collected.push(line.slice(baseIndent));
    index += 1;
  }

  while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();

  const folded = style.startsWith('>')
    ? collected.reduce((accumulator: string[], line) => {
        if (line === '') {
          accumulator.push('');
          return accumulator;
        }
        const last = accumulator[accumulator.length - 1];
        if (last === undefined || last === '') accumulator.push(line);
        else accumulator[accumulator.length - 1] = `${last} ${line}`;
        return accumulator;
      }, [])
    : collected;

  const text = folded.join('\n');

  return { value: style.endsWith('-') ? text : `${text}\n`, next: index };
}

function parseMap(lines: string[], start: number, baseIndent: number): { value: FrontmatterMap; next: number } {
  const map: FrontmatterMap = {};
  let index = start;

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (isBlank(line)) {
      index += 1;
      continue;
    }

    const indent = indentOf(line);
    if (indent < baseIndent) break;

    const match = KEY_LINE.exec(line.trim());
    if (!match) {
      throw new CliError(`Frontmatter line ${index + 1} is not "key: value": ${line.trim()}`, {
        exitCode: ExitCode.VALIDATION,
      });
    }

    const [, key, rest = ''] = match;
    index += 1;

    const trimmedRest = rest.trim();

    if (BLOCK_SCALAR_STYLES.includes(trimmedRest)) {
      const block = parseBlockScalar(lines, index, trimmedRest);
      map[key] = block.value;
      index = block.next;
      continue;
    }

    if (trimmedRest !== '') {
      map[key] = parseScalar(trimmedRest);
      continue;
    }

    let lookahead = index;
    while (lookahead < lines.length && isBlank(lines[lookahead] ?? '')) lookahead += 1;

    const child = lines[lookahead];
    if (child === undefined || indentOf(child) <= indent) {
      map[key] = null;
      continue;
    }

    const childIndent = indentOf(child);

    if (child.trim().startsWith('- ') || child.trim() === '-') {
      const items: FrontmatterValue[] = [];
      index = lookahead;
      while (index < lines.length) {
        const item = lines[index] ?? '';
        if (isBlank(item)) {
          index += 1;
          continue;
        }
        if (indentOf(item) < childIndent || !item.trim().startsWith('-')) break;
        const entry = item.trim().replace(/^-\s*/, '');
        if (BLOCK_SCALAR_STYLES.includes(entry)) {
          const block = parseBlockScalar(lines, index + 1, entry);
          items.push(block.value);
          index = block.next;
          continue;
        }
        const mapItem = BLOCK_LIST_KEYS.includes(key) ? LIST_ITEM_KEY.test(entry) : THREAD_KEYS.includes(squash(key)) && THREAD_ITEM_KEY.test(entry);
        if (mapItem) {
          const entryIndent = indentOf(item) + item.trim().length - entry.length;
          const shifted = [...lines];
          shifted[index] = `${' '.repeat(entryIndent)}${entry}`;
          const nested = parseMap(shifted, index, entryIndent);
          items.push(nested.value);
          index = nested.next;
          continue;
        }
        items.push(parseScalar(entry));
        index += 1;
      }
      map[key] = items;
      continue;
    }

    const nested = parseMap(lines, lookahead, childIndent);
    map[key] = nested.value;
    index = nested.next;
  }

  return { value: map, next: index };
}

export function parseFrontmatter(source: string): Frontmatter {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  if (!/^---[ \t]*\n/.test(normalized)) {
    return { data: {}, body: normalized };
  }

  const lines = normalized.split('\n');
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)[ \t]*$/.test(line));

  if (end === -1) {
    throw new CliError('Frontmatter opened with --- but never closed.', {
      exitCode: ExitCode.VALIDATION,
      hint: 'Close the block with a line containing only ---',
    });
  }

  const { value } = parseMap(lines.slice(1, end), 0, 0);

  return { data: value, body: lines.slice(end + 1).join('\n') };
}

const asStringList = (value: FrontmatterValue, key: string): string[] => {
  if (typeof value === 'string')
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  if (Array.isArray(value)) return value.map((item) => asString(item, key));
  throw new CliError(`Frontmatter key "${key}" must be a string or a list.`, {
    exitCode: ExitCode.VALIDATION,
  });
};

const asString = (value: FrontmatterValue, key: string): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw new CliError(`Frontmatter key "${key}" must be a string.`, {
    exitCode: ExitCode.VALIDATION,
  });
};

const asBoolean = (value: FrontmatterValue, key: string): boolean => {
  if (typeof value === 'boolean') return value;
  throw new CliError(`Frontmatter key "${key}" must be true or false.`, {
    exitCode: ExitCode.VALIDATION,
  });
};

const asNumber = (value: FrontmatterValue, key: string): number => {
  if (typeof value === 'number') return value;
  throw new CliError(`Frontmatter key "${key}" must be a number.`, {
    exitCode: ExitCode.VALIDATION,
  });
};

const asMap = (value: FrontmatterValue, key: string): FrontmatterMap => {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  throw new CliError(`Frontmatter key "${key}" must be a block of keys.`, {
    exitCode: ExitCode.VALIDATION,
  });
};

const asWeekdays = (value: FrontmatterValue, key: string): Weekday[] => {
  const items = Array.isArray(value) ? value.map((item) => asString(item, key)) : [asString(value, key)];

  return items.map((item) => {
    if (item.includes(',')) {
      throw new CliError(`Frontmatter key "${key}" takes one weekday per list item, got "${item}".`, {
        exitCode: ExitCode.VALIDATION,
        hint: `Write a YAML list: ${key}: [MONDAY, THURSDAY]`,
      });
    }
    return normalizeWeekday(item);
  });
};

function platformKey(key: string): PlatformType | undefined {
  const lower = key.toLowerCase();
  const alias = PLATFORM_ALIASES[lower];
  if (alias) return alias;
  const upper = key.toUpperCase();
  return (PLATFORM_TYPES as readonly string[]).includes(upper) ? (upper as PlatformType) : undefined;
}

const BLOCK_EXTRA_KEYS: Record<
  string,
  | 'firstComment'
  | 'firstCommentDelay'
  | 'firstCommentMedia'
  | 'thread'
  | 'thumbnailUrl'
  | 'thumbnailTimestampMs'
  | 'aspectRatio'
  | 'fit'
  | 'keepLinks'
  | 'media'
  | 'alt'
> = {
  firstcomment: 'firstComment',
  comment: 'firstComment',
  firstcommentdelay: 'firstCommentDelay',
  firstcommentdelayminutes: 'firstCommentDelay',
  commentdelay: 'firstCommentDelay',
  firstcommentmedia: 'firstCommentMedia',
  firstcommentimages: 'firstCommentMedia',
  commentmedia: 'firstCommentMedia',
  thread: 'thread',
  threadreplies: 'thread',
  replies: 'thread',
  thumbnail: 'thumbnailUrl',
  thumbnailurl: 'thumbnailUrl',
  thumbnailms: 'thumbnailTimestampMs',
  thumbnailtimestampms: 'thumbnailTimestampMs',
  aspect: 'aspectRatio',
  aspectratio: 'aspectRatio',
  fit: 'fit',
  aspectratiofit: 'fit',
  keeplinks: 'keepLinks',
  media: 'media',
  mediaurls: 'media',
  alt: 'alt',
  alts: 'alt',
  alttext: 'alt',
  alttexts: 'alt',
  mediaalttexts: 'alt',
};

export function setFirstComment(input: PostInput, platform: PlatformType, text: string): void {
  input.firstComments = { ...input.firstComments, [platform]: text };
}

export function setFirstCommentDelay(input: PostInput, platform: PlatformType, minutes: number): void {
  input.firstCommentDelays = { ...input.firstCommentDelays, [platform]: minutes };
}

export function setFirstCommentMedia(input: PostInput, platform: PlatformType, media: string[]): void {
  input.firstCommentMedia = { ...input.firstCommentMedia, [platform]: media };
}

export function setThreadReplies(input: PostInput, platform: PlatformType, replies: ThreadReplyInput[]): void {
  input.threadReplies = { ...input.threadReplies, [platform]: replies };
}

const THREAD_ITEM_MEDIA_KEYS: readonly string[] = ['media', 'mediaurls', 'images'];

function asThreadReply(value: FrontmatterValue, key: string): ThreadReplyInput {
  if (value === null) {
    throw new CliError(`Frontmatter key "${key}" has an empty reply.`, {
      exitCode: ExitCode.VALIDATION,
      hint: 'Give each reply a text, or a block with text: and media:',
    });
  }
  if (typeof value !== 'object' || Array.isArray(value)) return { text: asString(value, key), media: [] };

  const reply: ThreadReplyInput = { text: '', media: [] };
  for (const [field, fieldValue] of Object.entries(value)) {
    const label = `${key}.${field}`;
    if (fieldValue === null) continue;
    if (squash(field) === 'text') {
      reply.text = asString(fieldValue, label);
      continue;
    }
    if (THREAD_ITEM_MEDIA_KEYS.includes(squash(field))) {
      reply.media = Array.isArray(fieldValue) ? fieldValue.map((item) => asString(item, label)) : [asString(fieldValue, label)];
      continue;
    }
    throw new CliError(`Unknown thread reply key "${label}".`, {
      exitCode: ExitCode.VALIDATION,
      hint: 'A reply takes text: and media: (a list of image paths or URLs)',
    });
  }
  return reply;
}

function asThreadReplies(value: FrontmatterValue, key: string): ThreadReplyInput[] {
  if (!Array.isArray(value)) {
    throw new CliError(`Frontmatter key "${key}" must be a YAML list, one reply per item.`, {
      exitCode: ExitCode.VALIDATION,
      hint: 'Write one reply per line under the key, as in "  - Second post"',
    });
  }
  return value.map((item, index) => asThreadReply(item, `${key}[${index + 1}]`));
}

export function setPlatformThumbnail(input: PostInput, platform: PlatformType, thumbnail: ThumbnailInput): void {
  input.platformThumbnails = {
    ...input.platformThumbnails,
    [platform]: { ...input.platformThumbnails?.[platform], ...thumbnail },
  };
}

export function setPlatformAspectRatio(input: PostInput, platform: PlatformType, aspect: AspectRatioInput): void {
  input.platformAspectRatios = {
    ...input.platformAspectRatios,
    [platform]: { ...input.platformAspectRatios?.[platform], ...aspect },
  };
}

export function setPlatformMedia(input: PostInput, platform: PlatformType, media: PlatformMediaInput): void {
  input.platformMedia = {
    ...input.platformMedia,
    [platform]: { ...input.platformMedia?.[platform], ...media },
  };
}

function takePlatformExtras(input: PostInput, platform: PlatformType, block: FrontmatterMap, blockKey: string): FrontmatterMap {
  const config: FrontmatterMap = {};

  for (const [key, value] of Object.entries(block)) {
    const extra = BLOCK_EXTRA_KEYS[squash(key)];
    const label = `${blockKey}.${key}`;

    if (!extra || value === null) {
      if (value !== null) config[key] = value;
      continue;
    }
    if (extra === 'firstComment') setFirstComment(input, platform, asString(value, label));
    if (extra === 'firstCommentDelay') setFirstCommentDelay(input, platform, asNumber(value, label));
    if (extra === 'firstCommentMedia') {
      setFirstCommentMedia(input, platform, Array.isArray(value) ? value.map((item) => asString(item, label)) : [asString(value, label)]);
    }
    if (extra === 'thread') setThreadReplies(input, platform, asThreadReplies(value, label));
    if (extra === 'thumbnailUrl') setPlatformThumbnail(input, platform, { thumbnailUrl: asString(value, label) });
    if (extra === 'thumbnailTimestampMs') {
      setPlatformThumbnail(input, platform, { thumbnailTimestampMs: asMilliseconds(value, label) });
    }
    if (extra === 'aspectRatio') {
      setPlatformAspectRatio(input, platform, {
        aspectRatio: normalizeAspectRatio(asString(value, label), ExitCode.VALIDATION),
      });
    }
    if (extra === 'fit') {
      setPlatformAspectRatio(input, platform, { fit: normalizeAspectRatioFit(asString(value, label), ExitCode.VALIDATION) });
    }
    if (extra === 'media') setPlatformMedia(input, platform, { media: asStringList(value, label) });
    if (extra === 'alt') {
      setPlatformMedia(input, platform, {
        alt: Array.isArray(value) ? value.map((item) => asString(item, label)) : [asString(value, label)],
      });
    }
    if (extra === 'keepLinks') {
      if (platform !== 'TWITTER') {
        throw new CliError(`Frontmatter key "${label}" only applies to X (TWITTER).`, { exitCode: ExitCode.VALIDATION });
      }
      input.twitterKeepLinks = asBoolean(value, label);
    }
  }

  return config;
}

const asMilliseconds = (value: FrontmatterValue, key: string): number => {
  const ms = asNumber(value, key);
  if (!Number.isInteger(ms) || ms < 0) {
    throw new CliError(`Frontmatter key "${key}" must be a whole number of milliseconds.`, {
      exitCode: ExitCode.VALIDATION,
    });
  }
  return ms;
};

export function parsePostInput(source: string): PostInput {
  const { data, body } = parseFrontmatter(source);
  const input: PostInput = {};
  const text = body.trim();

  if (text !== '') input.text = text;

  for (const [rawKey, value] of Object.entries(data)) {
    if (value === null) continue;

    const target = SCALAR_KEYS.get(rawKey.toLowerCase());

    if (target === 'text') {
      input.text = asString(value, rawKey);
      continue;
    }
    if (target === 'platforms') {
      input.platforms = asStringList(value, rawKey).map(normalizePlatformName);
      continue;
    }
    if (target === 'accounts') {
      input.accounts = [...(input.accounts ?? []), ...asStringList(value, rawKey)];
      continue;
    }
    if (target === 'contentType') {
      input.contentType = normalizeContentType(asString(value, rawKey));
      continue;
    }
    if (target === 'at') {
      input.at = asString(value, rawKey);
      continue;
    }
    if (target === 'timezone') {
      input.timezone = asString(value, rawKey);
      continue;
    }
    if (target === 'media') {
      input.media = asStringList(value, rawKey);
      continue;
    }
    if (target === 'alt') {
      input.alt = Array.isArray(value) ? value.map((item) => asString(item, rawKey)) : [asString(value, rawKey)];
      continue;
    }
    if (target === 'thumbnail') {
      input.thumbnail = asString(value, rawKey);
      continue;
    }
    if (target === 'thumbnailMs') {
      input.thumbnailMs = asNumber(value, rawKey);
      continue;
    }
    if (target === 'draft') {
      input.draft = asBoolean(value, rawKey);
      continue;
    }
    if (target === 'frequency') {
      input.recurrence = { ...input.recurrence, frequency: normalizeFrequency(asString(value, rawKey)) };
      continue;
    }
    if (target === 'interval') {
      input.recurrence = {
        ...input.recurrence,
        interval: assertWholeNumberInRange(asNumber(value, rawKey), `Frontmatter key "${rawKey}"`, 1, RECURRENCE_MAX_INTERVAL, ExitCode.VALIDATION),
      };
      continue;
    }
    if (target === 'weekdays') {
      input.recurrence = { ...input.recurrence, weekdays: asWeekdays(value, rawKey) };
      continue;
    }
    if (target === 'endsOn') {
      input.recurrence = {
        ...input.recurrence,
        endsOn: assertCalendarDate(asString(value, rawKey), `Frontmatter key "${rawKey}"`, ExitCode.VALIDATION),
      };
      continue;
    }
    if (target === 'maxOccurrences') {
      input.recurrence = {
        ...input.recurrence,
        maxOccurrences: assertWholeNumberInRange(
          asNumber(value, rawKey),
          `Frontmatter key "${rawKey}"`,
          RECURRENCE_MIN_OCCURRENCES,
          RECURRENCE_MAX_OCCURRENCES,
          ExitCode.VALIDATION
        ),
      };
      continue;
    }
    if (target === 'twitterKeepLinks') {
      input.twitterKeepLinks = asBoolean(value, rawKey);
      continue;
    }
    if (target === 'labels') {
      input.labels = asStringList(value, rawKey);
      continue;
    }
    if (target === 'queueId') {
      input.queueId = asString(value, rawKey).trim();
      continue;
    }
    if (target === 'queuePosition') {
      input.queuePosition = normalizeQueuePosition(asString(value, rawKey), ExitCode.VALIDATION);
      continue;
    }
    if (target === 'publishManually') {
      input.publishManually = asStringList(value, rawKey);
      continue;
    }
    if (target === 'documentTitle') {
      input.platformConfigs = {
        ...input.platformConfigs,
        LINKEDIN: { ...input.platformConfigs?.LINKEDIN, documentTitle: asString(value, rawKey) },
      };
      continue;
    }

    const platform = platformKey(rawKey);

    if (!platform) {
      throw new CliError(`Unknown frontmatter key "${rawKey}".`, {
        exitCode: ExitCode.VALIDATION,
        hint: `Known keys: ${[...new Set(SCALAR_KEYS.keys())].join(', ')}, or a platform name`,
      });
    }

    if (typeof value === 'string') {
      input.platformTexts = { ...input.platformTexts, [platform]: value };
      continue;
    }

    const block = asMap(value, rawKey);
    const { text: platformText, ...rest } = block;
    const config = takePlatformExtras(input, platform, rest, rawKey);

    if (platformText !== undefined && platformText !== null) {
      input.platformTexts = {
        ...input.platformTexts,
        [platform]: asString(platformText, `${rawKey}.text`),
      };
    }

    if (Object.keys(config).length > 0) {
      input.platformConfigs = {
        ...input.platformConfigs,
        [platform]: { ...input.platformConfigs?.[platform], ...config },
      };
    }
  }

  return input;
}

export function mergePostInput(base: PostInput, override: PostInput): PostInput {
  const merged: PostInput = { ...base };

  for (const [key, value] of Object.entries(override) as [keyof PostInput, unknown][]) {
    if (value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    Object.assign(merged, { [key]: value });
  }

  if (base.platformTexts || override.platformTexts) {
    merged.platformTexts = { ...base.platformTexts, ...override.platformTexts };
  }

  if (base.platformConfigs || override.platformConfigs) {
    merged.platformConfigs = { ...base.platformConfigs };
    for (const [platform, config] of Object.entries(override.platformConfigs ?? {})) {
      merged.platformConfigs[platform as PlatformType] = {
        ...merged.platformConfigs[platform as PlatformType],
        ...config,
      };
    }
  }

  if (base.firstComments || override.firstComments) {
    merged.firstComments = { ...base.firstComments, ...override.firstComments };
  }

  if (base.firstCommentDelays || override.firstCommentDelays) {
    merged.firstCommentDelays = { ...base.firstCommentDelays, ...override.firstCommentDelays };
  }

  if (base.firstCommentMedia || override.firstCommentMedia) {
    merged.firstCommentMedia = { ...base.firstCommentMedia, ...override.firstCommentMedia };
  }

  if (base.threadReplies || override.threadReplies) {
    merged.threadReplies = { ...base.threadReplies, ...override.threadReplies };
  }

  for (const key of ['platformThumbnails', 'platformAspectRatios', 'platformMedia'] as const) {
    if (!base[key] && !override[key]) continue;
    const combined: Record<string, object> = { ...base[key] };
    for (const [platform, entry] of Object.entries(override[key] ?? {})) {
      combined[platform] = { ...combined[platform], ...entry };
    }
    Object.assign(merged, { [key]: combined });
  }

  if (base.recurrence || override.recurrence) {
    const overridesEnd = override.recurrence?.endsOn !== undefined || override.recurrence?.maxOccurrences !== undefined;
    merged.recurrence = {
      ...base.recurrence,
      ...(overridesEnd ? { endsOn: undefined, maxOccurrences: undefined } : {}),
      ...override.recurrence,
    };
  }

  return merged;
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString('utf8');
}

export async function readSource(path: string): Promise<string> {
  if (path === '-') {
    const source = await readStdin();
    if (source.trim() === '') {
      throw new CliError('Nothing arrived on stdin.', { exitCode: ExitCode.USAGE });
    }
    return source;
  }

  try {
    return await readFile(resolvePath(path), 'utf8');
  } catch (error) {
    throw new CliError(`Cannot read ${path}: ${(error as Error).message}`, {
      exitCode: ExitCode.USAGE,
      cause: error,
    });
  }
}

export async function readPostInput(path: string): Promise<PostInput> {
  return parsePostInput(await readSource(path));
}

export function inferContentType(mediaCount: number, mimeTypes: string[]): ContentType {
  if (mediaCount === 0) return 'TEXT';
  if (mimeTypes.some(isDocumentMimeType)) return 'DOCUMENT';
  if (mediaCount > 1) return 'CAROUSEL';
  return mimeTypes[0]?.startsWith('video/') ? 'VIDEO' : 'IMAGE';
}

export function inferContentTypeFromReferences(references: string[]): ContentType {
  return inferContentType(references.length, references.map(guessMimeType));
}

export function isRemoteMedia(reference: string): boolean {
  return /^https?:\/\//i.test(reference);
}

const UPLOAD_CHUNK = 20;

export interface LocalMedia {
  reference: string;
  path: string;
  fileName: string;
  mimeType: UploadMimeType;
  size: number;
  hash: string;
}

export async function inspectLocalMedia(reference: string): Promise<LocalMedia> {
  const path = resolvePath(reference);

  let size: number;
  try {
    const stats = await stat(path);
    if (!stats.isFile()) {
      throw new CliError(`${reference} is not a file.`, { exitCode: ExitCode.USAGE });
    }
    size = stats.size;
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`Media file not found: ${reference}`, {
      exitCode: ExitCode.USAGE,
      cause: error,
    });
  }

  const bytes = await readFile(path);
  const head = bytes.subarray(0, SNIFF_BYTES);
  const mimeType = sniffMimeType(head, path);

  if (!mimeType) {
    throw new CliError(`${reference} is not a supported media file.`, {
      exitCode: ExitCode.VALIDATION,
      hint: unsupportedMediaHint(head),
    });
  }

  const limit = maxBytesFor(mimeType);

  if (size > limit) {
    throw new CliError(`${reference} is ${formatBytes(size)}, over the ${formatBytes(limit)} limit for ${mimeType}.`, {
      exitCode: ExitCode.VALIDATION,
    });
  }

  return {
    reference,
    path,
    fileName: uploadFileName(basename(path), mimeType),
    mimeType,
    size,
    hash: createHash('sha256').update(bytes).digest('hex'),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

async function putMedia(uploadUrl: string, media: LocalMedia): Promise<void> {
  const bytes = await readFile(media.path);

  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': media.mimeType },
      body: new Uint8Array(bytes),
    });
  } catch (error) {
    throw new CliError(`Upload of ${media.reference} failed: ${(error as Error).message}`, {
      exitCode: ExitCode.NETWORK,
      cause: error,
    });
  }

  if (!response.ok) {
    throw new CliError(`Upload of ${media.reference} was rejected with ${response.status} ${response.statusText}.`, { exitCode: ExitCode.GENERIC });
  }
}

export interface UploadMediaOptions {
  concurrency?: number;
  onUploaded?: (media: LocalMedia, publicUrl: string) => void;
}

export async function uploadLocalMedia(references: string[], options: UploadMediaOptions = {}): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const locals = new Map<string, LocalMedia>();

  for (const reference of references) {
    if (isRemoteMedia(reference)) {
      urls.set(reference, reference);
      continue;
    }
    if (locals.has(reference)) continue;
    locals.set(reference, await inspectLocalMedia(reference));
  }

  const byHash = new Map<string, LocalMedia>();
  for (const media of locals.values()) {
    if (!byHash.has(media.hash)) byHash.set(media.hash, media);
  }

  const unique = [...byHash.values()];
  const publicByHash = new Map<string, string>();

  for (let start = 0; start < unique.length; start += UPLOAD_CHUNK) {
    const chunk = unique.slice(start, start + UPLOAD_CHUNK);
    const minted = await createUploadUrls({
      files: chunk.map((media) => ({ fileName: media.fileName, mimeType: media.mimeType })),
    });

    if (minted.urls.length !== chunk.length) {
      throw new CliError(`Asked for ${chunk.length} upload URLs and got ${minted.urls.length}.`, { exitCode: ExitCode.GENERIC });
    }

    const concurrency = Math.max(1, options.concurrency ?? 4);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < chunk.length) {
        const index = cursor;
        cursor += 1;
        const media = chunk[index];
        const slot = minted.urls[index];
        if (!media || !slot) continue;
        await putMedia(slot.uploadUrl, media);
        publicByHash.set(media.hash, slot.publicUrl);
        options.onUploaded?.(media, slot.publicUrl);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, chunk.length) }, worker));
  }

  for (const [reference, media] of locals) {
    const publicUrl = publicByHash.get(media.hash);
    if (publicUrl) urls.set(reference, publicUrl);
  }

  return urls;
}

export interface BuildPostBodyOptions {
  accounts: SocialAccount[];
  mediaUrls?: string[];
  requireTargets?: boolean;
  requireContent?: boolean;
}

export interface TargetRouting {
  targets: PostTargets;
  platforms: PlatformType[];
  connectionsByPlatform: Map<PlatformType, string[]>;
}

function routeAccounts(ids: string[], platforms: PlatformType[], accounts: SocialAccount[]): TargetRouting {
  const targets: PostTargets = {};
  const connectionsByPlatform = new Map<PlatformType, string[]>();
  const resolved = [...platforms];

  for (const id of ids) {
    const account = accounts.find((candidate) => candidate.id === id || candidate.pageId === id);

    if (!account) {
      throw new CliError(`No connected account with id "${id}" in this workspace.`, {
        exitCode: ExitCode.NOT_FOUND,
        hint: 'List them with: adaptlypost accounts list',
      });
    }

    if (!resolved.includes(account.platform)) resolved.push(account.platform);

    const field = CONNECTION_FIELD[account.platform];
    const existing = (targets[field] as string[] | undefined) ?? [];
    if (!existing.includes(account.id)) existing.push(account.id);
    Object.assign(targets, { [field]: existing });

    const known = connectionsByPlatform.get(account.platform) ?? [];
    if (!known.includes(account.id)) known.push(account.id);
    connectionsByPlatform.set(account.platform, known);
  }

  return { targets, platforms: resolved, connectionsByPlatform };
}

function publishManuallyTargets(ids: readonly string[] | undefined, routing: TargetRouting, accounts: readonly SocialAccount[]): PostTargets {
  if (!ids?.length) return {};
  const routed = [...routing.connectionsByPlatform.values()].flat();
  const resolved = ids.map((id) => {
    const account = accounts.find((candidate) => candidate.id === id || candidate.pageId === id);
    if (!account || !routed.includes(account.id)) {
      throw new CliError(`"${id}" is not an account of this post, so it cannot be posted by hand.`, {
        exitCode: ExitCode.VALIDATION,
        hint: 'Pass the same id to --account as well',
      });
    }
    return account.id;
  });
  return { publishManuallyAccountIds: [...new Set(resolved)] };
}

export function buildConfigs(input: PostInput, routing: TargetRouting): PostTargets {
  const configs: PostTargets = {};

  for (const [rawPlatform, config] of Object.entries(input.platformConfigs ?? {})) {
    const platform = rawPlatform as PlatformType;
    const field = CONFIG_FIELD[platform];

    if (!field) {
      throw new CliError(`${platform} has no per-platform config.`, {
        exitCode: ExitCode.VALIDATION,
        hint: `Configs exist for: ${Object.keys(CONFIG_FIELD).join(', ')}`,
      });
    }

    assertConfigKeys(platform, config);
    const normalized = normalizeConfig(platform, config);

    const documentTitle = platform === 'LINKEDIN' ? config.documentTitle : undefined;
    if (typeof documentTitle === 'string' && documentTitle.length > MAX_DOCUMENT_TITLE_LENGTH) {
      throw new CliError(`The LinkedIn document title is ${documentTitle.length} characters; the limit is ${MAX_DOCUMENT_TITLE_LENGTH}.`, {
        exitCode: ExitCode.VALIDATION,
      });
    }

    const connections = routing.connectionsByPlatform.get(platform) ?? [];

    if (connections.length === 0) {
      throw new CliError(`A ${platform} config needs a ${platform} account.`, {
        exitCode: ExitCode.VALIDATION,
        hint: `Add one with --account <id>`,
      });
    }

    const entries = connections.map((connectionId) =>
      platform === 'FACEBOOK' ? { pageId: connectionId, ...normalized } : { connectionId, ...normalized }
    );

    Object.assign(configs, { [field]: entries });
  }

  return configs;
}

const INSTAGRAM_USERNAME = /^@?[A-Za-z0-9._]{1,30}$/;
const FACEBOOK_PRESET_ID = /^\d{1,20}$/;
const GOOGLE_BUSINESS_EVENT_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

const configError = (message: string, hint?: string): CliError => new CliError(message, { exitCode: ExitCode.VALIDATION, hint });

function configString(value: FrontmatterValue | undefined, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value === 'number') throw configError(`${label} must be written in quotes, it is too long for a number.`);
  if (typeof value === 'boolean') return String(value);
  throw configError(`${label} must be a string.`);
}

function configBoolean(value: FrontmatterValue | undefined, label: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw configError(`${label} must be true or false.`);
  return value;
}

function instagramUsername(value: FrontmatterValue | undefined, label: string): string {
  const raw = configString(value, label)?.trim() ?? '';
  if (!INSTAGRAM_USERNAME.test(raw)) {
    throw configError(`"${raw}" is not an Instagram username.`, 'Use 1 to 30 letters, digits, dots or underscores, with or without a leading @');
  }
  return raw.replace(/^@/, '');
}

function normalizeCollaborators(value: FrontmatterValue | undefined): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const usernames: string[] = [];

  for (const entry of list) {
    const username = instagramUsername(entry, 'INSTAGRAM collaborators');
    if (!usernames.some((known) => known.toLowerCase() === username.toLowerCase())) usernames.push(username);
  }

  if (usernames.length > INSTAGRAM_COLLABORATORS_MAX) {
    throw configError(`Instagram takes up to ${INSTAGRAM_COLLABORATORS_MAX} collaborators, got ${usernames.length}.`);
  }
  return usernames;
}

function normalizeTagPosition(value: FrontmatterValue | undefined, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  const position = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > 1) {
    throw configError(
      `${label} must be a number from 0 to 1, got ${JSON.stringify(value)}.`,
      'Measure from the top-left corner: x from left to right, y from top to bottom'
    );
  }
  return position;
}

function normalizeUserTags(value: FrontmatterValue | undefined): FrontmatterMap[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const tags: FrontmatterMap[] = [];

  for (const [index, entry] of list.entries()) {
    const label = `INSTAGRAM userTags tag ${index + 1}`;
    const tag = typeof entry === 'string' ? { username: entry } : entry;
    if (tag === null || typeof tag !== 'object' || Array.isArray(tag)) {
      throw configError(`${label} must be a username or a block with username, x and y.`);
    }

    for (const key of Object.keys(tag)) {
      if (!(INSTAGRAM_USER_TAG_KEYS as readonly string[]).includes(key)) {
        const suggestion = closestConfigKey(key, INSTAGRAM_USER_TAG_KEYS);
        throw configError(
          `Unknown ${label} key "${key}".${suggestion ? ` Did you mean "${suggestion}"?` : ''}`,
          `tag keys: ${INSTAGRAM_USER_TAG_KEYS.join(', ')}`
        );
      }
    }

    const username = instagramUsername(tag.username, `${label} username`);
    const x = normalizeTagPosition(tag.x, `${label} x`);
    const y = normalizeTagPosition(tag.y, `${label} y`);
    if ((x === undefined) !== (y === undefined)) {
      throw configError(`${label} has only one of x and y.`, 'Give both, or neither on a story or a video');
    }
    if (!tags.some((known) => typeof known.username === 'string' && known.username.toLowerCase() === username.toLowerCase())) {
      tags.push(definedEntries({ username, x, y }));
    }
  }

  if (tags.length > INSTAGRAM_USER_TAGS_MAX) {
    throw configError(`Instagram takes up to ${INSTAGRAM_USER_TAGS_MAX} user tags, got ${tags.length}.`);
  }
  return tags;
}

function normalizeAudioVolume(value: FrontmatterValue | undefined, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return assertWholeNumberInRange(Number(value), label, INSTAGRAM_AUDIO_VOLUME_MIN, INSTAGRAM_AUDIO_VOLUME_MAX, ExitCode.VALIDATION);
}

function normalizeInstagramAudio(value: FrontmatterValue | undefined): FrontmatterMap | undefined {
  if (value === undefined || value === null) return undefined;
  const audio = typeof value === 'string' ? { audioId: value } : value;
  if (typeof audio !== 'object' || Array.isArray(audio)) {
    throw configError('INSTAGRAM audio must be an audio id or a block with audioId.');
  }

  for (const key of Object.keys(audio)) {
    if (!(INSTAGRAM_AUDIO_KEYS as readonly string[]).includes(key)) {
      const suggestion = closestConfigKey(key, INSTAGRAM_AUDIO_KEYS);
      throw configError(
        `Unknown INSTAGRAM audio key "${key}".${suggestion ? ` Did you mean "${suggestion}"?` : ''}`,
        `audio keys: ${INSTAGRAM_AUDIO_KEYS.join(', ')}`
      );
    }
  }

  const audioId = configString(audio.audioId, 'INSTAGRAM audio.audioId')?.trim();
  if (!audioId) {
    throw configError('INSTAGRAM audio needs an audioId.', 'Find one with: adaptlypost accounts instagram-audio <id>');
  }

  return definedEntries({
    audioId,
    title: configString(audio.title, 'INSTAGRAM audio.title'),
    artist: configString(audio.artist, 'INSTAGRAM audio.artist'),
    audioVolume: normalizeAudioVolume(audio.audioVolume, 'INSTAGRAM audio.audioVolume'),
    videoVolume: normalizeAudioVolume(audio.videoVolume, 'INSTAGRAM audio.videoVolume'),
  });
}

function normalizeCarouselCards(value: FrontmatterValue | undefined): FrontmatterMap[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];

  if (list.length > FACEBOOK_CAROUSEL_CARDS_MAX) {
    throw configError(
      `A Facebook carousel takes up to ${FACEBOOK_CAROUSEL_CARDS_MAX} cards, got ${list.length}.`,
      'Give one card per image, 2 to 5 images'
    );
  }

  return list.map((entry, index) => {
    const label = `FACEBOOK carouselCards card ${index + 1}`;
    const card = typeof entry === 'string' ? { link: entry } : entry;
    if (card === null || typeof card !== 'object' || Array.isArray(card)) {
      throw configError(`${label} must be a link or a block with link, title and description.`);
    }

    for (const key of Object.keys(card)) {
      if (!(FACEBOOK_CARD_KEYS as readonly string[]).includes(key)) {
        const suggestion = closestConfigKey(key, FACEBOOK_CARD_KEYS);
        throw configError(
          `Unknown ${label} key "${key}".${suggestion ? ` Did you mean "${suggestion}"?` : ''}`,
          `card keys: ${FACEBOOK_CARD_KEYS.join(', ')}`
        );
      }
    }

    const link = configString(card.link, `${label} link`)?.trim();
    if (!link) throw configError(`${label} needs a link.`, 'Every card opens its own link, for example https://acme.example/shoes');

    return definedEntries({
      link,
      title: configString(card.title, `${label} title`)?.trim() || undefined,
      description: configString(card.description, `${label} description`)?.trim() || undefined,
    });
  });
}

function definedEntries(entries: Record<string, FrontmatterValue | undefined>): FrontmatterMap {
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, FrontmatterValue] => entry[1] !== undefined));
}

function normalizeGoogleBusinessConfig(config: FrontmatterMap): FrontmatterMap {
  const topicType = pickEnum(
    configString(config.topicType, 'GOOGLE_BUSINESS topicType') ?? 'STANDARD',
    GOOGLE_BUSINESS_TOPIC_TYPES,
    'Google Business topic type',
    ExitCode.VALIDATION
  );
  const rawCta = configString(config.callToActionType, 'GOOGLE_BUSINESS callToActionType');
  const callToActionType =
    rawCta === undefined ? undefined : pickEnum(rawCta, GOOGLE_BUSINESS_CALL_TO_ACTION_TYPES, 'Google Business call to action', ExitCode.VALIDATION);

  const normalized = definedEntries({
    topicType,
    callToActionType,
    callToActionUrl: configString(config.callToActionUrl, 'GOOGLE_BUSINESS callToActionUrl'),
    eventTitle: configString(config.eventTitle, 'GOOGLE_BUSINESS eventTitle'),
    eventStart: configString(config.eventStart, 'GOOGLE_BUSINESS eventStart'),
    eventEnd: configString(config.eventEnd, 'GOOGLE_BUSINESS eventEnd'),
    offerCouponCode: configString(config.offerCouponCode, 'GOOGLE_BUSINESS offerCouponCode'),
    offerRedeemUrl: configString(config.offerRedeemUrl, 'GOOGLE_BUSINESS offerRedeemUrl'),
    offerTerms: configString(config.offerTerms, 'GOOGLE_BUSINESS offerTerms'),
  });

  if (callToActionType && callToActionType !== 'CALL' && !normalized.callToActionUrl) {
    throw configError(
      `A ${callToActionType} button on Google Business Profile needs a link.`,
      'Add --gbp-cta-url <url>, or use CALL to dial the phone number on the profile'
    );
  }

  if (topicType !== 'STANDARD') {
    const missing = (['eventTitle', 'eventStart', 'eventEnd'] as const).filter((key) => !normalized[key]);
    if (missing.length > 0) {
      throw configError(
        `A Google Business ${topicType} post needs ${missing.join(', ')}.`,
        'Pass --gbp-event-title, --gbp-event-start and --gbp-event-end'
      );
    }
  }

  for (const key of ['eventStart', 'eventEnd'] as const) {
    const value = normalized[key];
    if (typeof value === 'string' && !GOOGLE_BUSINESS_EVENT_DATE.test(value)) {
      throw configError(
        `Google Business ${key} must be YYYY-MM-DD or YYYY-MM-DDTHH:mm, got "${value}".`,
        "Use the business's local time, with no offset"
      );
    }
  }

  return normalized;
}

function normalizeTumblrTags(value: FrontmatterValue | undefined): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const tags: string[] = [];

  for (const [index, entry] of list.entries()) {
    if (entry === null) {
      throw configError(`TUMBLR tag ${index + 1} is empty.`, 'Quote a tag that starts with #, as in "#art"');
    }
    const raw = configString(entry, `TUMBLR tag ${index + 1}`) ?? '';
    if (raw.includes(',')) {
      throw configError(
        `The Tumblr tag "${raw}" has a comma.`,
        'Tumblr splits tags on commas. Give each tag its own --tumblr-tag, or its own list item'
      );
    }
    const tag = raw.trim().replace(/^#+/, '').trim();
    if (tag === '') continue;
    if (tag.length > TUMBLR_TAG_MAX_LENGTH) {
      throw configError(`The Tumblr tag "${tag}" is ${tag.length} characters; the limit is ${TUMBLR_TAG_MAX_LENGTH}.`);
    }
    if (!tags.some((known) => known.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }

  if (tags.length > TUMBLR_TAGS_MAX) {
    throw configError(`Tumblr takes up to ${TUMBLR_TAGS_MAX} tags, got ${tags.length}.`);
  }
  return tags.length > 0 ? tags : undefined;
}

function tumblrText(value: FrontmatterValue | undefined, key: string, limit: number): string | undefined {
  const text = configString(value, `TUMBLR ${key}`)?.trim();
  if (!text) return undefined;
  if (text.length > limit) {
    throw configError(`The Tumblr ${key} is ${text.length} characters; the limit is ${limit}.`);
  }
  return text;
}

function normalizeThreadsTopicTag(value: FrontmatterValue | undefined): string | undefined {
  const topic = configString(value, 'THREADS topicTag')?.trim();
  if (!topic) return undefined;
  if (topic.length > THREADS_TOPIC_TAG_MAX_LENGTH) {
    throw configError(`The Threads topic is ${topic.length} characters; the limit is ${THREADS_TOPIC_TAG_MAX_LENGTH}.`);
  }
  if (THREADS_TOPIC_TAG_FORBIDDEN.test(topic)) {
    throw configError(`The Threads topic "${topic}" cannot contain a period (.) or an ampersand (&).`);
  }
  return topic;
}

function normalizeRedditSubreddit(value: FrontmatterValue | undefined): string | undefined {
  const raw = configString(value, 'REDDIT subreddit')?.trim();
  if (!raw) return undefined;
  const name = raw.replace(/^\/?r\//i, '');
  if (!REDDIT_SUBREDDIT_PATTERN.test(name)) {
    throw configError(`"${raw}" is not a subreddit name.`, 'Give the name without r/: 2 to 21 letters, digits or underscores, as in SaaS');
  }
  return name;
}

function normalizeHttpLink(value: FrontmatterValue | undefined, name: string, maxLength: number): string | undefined {
  const link = configString(value, `${name} link`)?.trim() || undefined;
  if (link !== undefined && link.length > maxLength) {
    throw configError(`The ${name} link is ${link.length} characters; the limit is ${maxLength}.`);
  }
  if (link !== undefined && !/^https?:\/\/[^\s]+$/i.test(link)) {
    throw configError(`The ${name} link must be a public http or https URL, got "${link}".`);
  }
  return link;
}

function normalizeRedditConfig(config: FrontmatterMap): FrontmatterMap {
  const target = configString(config.target, 'REDDIT target');
  const subreddit = normalizeRedditSubreddit(config.subreddit);
  const impliedTarget: RedditPostTarget | undefined = subreddit === undefined ? undefined : 'SUBREDDIT';
  const title = configString(config.title, 'REDDIT title')?.trim() || undefined;
  if (title !== undefined && title.length > REDDIT_TITLE_MAX_LENGTH) {
    throw configError(`The Reddit title is ${title.length} characters; the limit is ${REDDIT_TITLE_MAX_LENGTH}.`);
  }
  return definedEntries({
    target: target === undefined ? impliedTarget : normalizeRedditPostTarget(target, ExitCode.VALIDATION),
    subreddit,
    title,
    flairId: configString(config.flairId, 'REDDIT flairId')?.trim() || undefined,
    link: normalizeHttpLink(config.link, 'Reddit', REDDIT_LINK_MAX_LENGTH),
    nsfw: configBoolean(config.nsfw, 'REDDIT nsfw'),
  });
}

function normalizeSnapchatConfig(config: FrontmatterMap): FrontmatterMap {
  const postType = configString(config.postType, 'SNAPCHAT postType');
  const storyDuration = configString(config.storyDuration, 'SNAPCHAT storyDuration');
  return definedEntries({
    postType: postType === undefined ? undefined : normalizeSnapchatPostType(postType, ExitCode.VALIDATION),
    storyDuration: storyDuration === undefined ? undefined : normalizeSnapchatStoryDuration(storyDuration, ExitCode.VALIDATION),
  });
}

function normalizeTumblrConfig(config: FrontmatterMap): FrontmatterMap {
  return definedEntries({
    tags: normalizeTumblrTags(config.tags),
    title: tumblrText(config.title, 'title', TUMBLR_TITLE_MAX_LENGTH),
    sourceUrl: tumblrText(config.sourceUrl, 'sourceUrl', TUMBLR_SOURCE_URL_MAX_LENGTH),
  });
}

function normalizeWordPressCategoryIds(value: FrontmatterValue | undefined): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const ids: number[] = [];

  for (const [index, entry] of list.entries()) {
    const raw = typeof entry === 'number' ? String(entry) : (configString(entry, `WORDPRESS category ${index + 1}`)?.trim() ?? '');
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw))) {
      throw configError(
        `WordPress category ids are whole numbers from 1 up, got "${raw}".`,
        "List the site's categories with: adaptlypost accounts wordpress-categories <accountId>"
      );
    }
    const id = Number(raw);
    if (!ids.includes(id)) ids.push(id);
  }

  if (ids.length > WORDPRESS_CATEGORIES_MAX) {
    throw configError(`A WordPress post takes up to ${WORDPRESS_CATEGORIES_MAX} categories, got ${ids.length}.`);
  }
  return ids.length > 0 ? ids : undefined;
}

function normalizeWordPressTags(value: FrontmatterValue | undefined): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const tags: string[] = [];

  for (const [index, entry] of list.entries()) {
    const tag = (configString(entry, `WORDPRESS tag ${index + 1}`) ?? '').trim();
    if (tag === '') continue;
    if (tag.length > WORDPRESS_TAG_MAX_LENGTH) {
      throw configError(`The WordPress tag "${tag}" is ${tag.length} characters; the limit is ${WORDPRESS_TAG_MAX_LENGTH}.`);
    }
    if (!tags.some((known) => known.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }

  if (tags.length > WORDPRESS_TAGS_MAX) {
    throw configError(`A WordPress post takes up to ${WORDPRESS_TAGS_MAX} tags, got ${tags.length}.`);
  }
  return tags.length > 0 ? tags : undefined;
}

function wordpressText(value: FrontmatterValue | undefined, key: string, limit: number): string | undefined {
  const text = configString(value, `WORDPRESS ${key}`)?.trim();
  if (!text) return undefined;
  if (text.length > limit) {
    throw configError(`The WordPress ${key} is ${text.length} characters; the limit is ${limit}.`);
  }
  return text;
}

function normalizeWordPressConfig(config: FrontmatterMap): FrontmatterMap {
  return definedEntries({
    title: wordpressText(config.title, 'title', WORDPRESS_TITLE_MAX_LENGTH),
    excerpt: wordpressText(config.excerpt, 'excerpt', WORDPRESS_EXCERPT_MAX_LENGTH),
    categoryIds: normalizeWordPressCategoryIds(config.categoryIds),
    tags: normalizeWordPressTags(config.tags),
    status: optionalWordPressStatus(configString(config.status, 'WORDPRESS status')),
  });
}

const optionalWordPressStatus = (value: string | undefined): WordPressPostStatus | undefined =>
  value === undefined ? undefined : normalizeWordPressStatus(value, ExitCode.VALIDATION);

function normalizeYouTubeLanguage(value: FrontmatterValue | undefined, key: 'defaultAudioLanguage' | 'captionLanguage'): string | null | undefined {
  if (value === null) return null;
  const language = configString(value, `YOUTUBE ${key}`)?.trim();
  if (language === undefined) return undefined;
  if (language.length > YOUTUBE_AUDIO_LANGUAGE_MAX_LENGTH || !YOUTUBE_AUDIO_LANGUAGE_PATTERN.test(language)) {
    throw configError(`"${language}" is not a language tag YouTube takes.`, 'Use a BCP-47 tag such as en, pt-BR or es-419');
  }
  return language;
}

function normalizeYouTubeCaption(config: FrontmatterMap): FrontmatterMap {
  const captionUrl = config.captionUrl === null ? null : configString(config.captionUrl, 'YOUTUBE captionUrl')?.trim();
  const captionLanguage = normalizeYouTubeLanguage(config.captionLanguage, 'captionLanguage');
  if ((captionUrl ?? null) === null && (captionLanguage ?? null) === null) return definedEntries({ captionUrl, captionLanguage });
  if (!captionUrl || !captionLanguage) {
    throw configError(
      'A YouTube caption needs both captionUrl and captionLanguage.',
      'Pass --yt-caption-url with --yt-caption-language, or --yt-caption-url none to clear a saved caption'
    );
  }
  return { captionUrl, captionLanguage };
}

function normalizePinterestName(
  value: FrontmatterValue | undefined,
  key: 'boardName' | 'boardSectionName',
  noun: 'board' | 'board section'
): string | undefined {
  const raw = configString(value, `PINTEREST ${key}`);
  if (raw === undefined) return undefined;
  const name = raw.trim();
  if (name === '') {
    throw configError(`The Pinterest ${noun} name is empty.`, `Give the ${noun}'s name, or leave ${key} out`);
  }
  if (name.length > PINTEREST_BOARD_NAME_MAX_LENGTH) {
    throw configError(`The Pinterest ${noun} name is ${name.length} characters; the limit is ${PINTEREST_BOARD_NAME_MAX_LENGTH}.`);
  }
  return name;
}

/** Picks the board a name means: one exact match, else one match ignoring case. */
export function pickPinterestBoard(boards: readonly PinterestBoard[], name: string, accountId: string): PinterestBoard {
  const wanted = name.trim();
  const exact = boards.filter((board) => board.name.trim() === wanted);
  const matches = exact.length > 0 ? exact : boards.filter((board) => board.name.trim().toLowerCase() === wanted.toLowerCase());

  const [only] = matches;
  if (matches.length === 1 && only) return only;

  if (matches.length === 0) {
    throw configError(
      `No board named "${wanted}" on this Pinterest account.`,
      `List its boards with: adaptlypost accounts pinterest-boards ${accountId}`
    );
  }

  throw configError(
    `${matches.length} boards on this Pinterest account are named "${wanted}". Pass boardId instead, one of: ${matches.map((board) => board.id).join(', ')}`,
    'Pick one with --pinterest-board <id>'
  );
}

export function normalizeConfig(platform: PlatformType, config: FrontmatterMap): FrontmatterMap {
  if (platform === 'GOOGLE_BUSINESS') return normalizeGoogleBusinessConfig(config);
  if (platform === 'TUMBLR') return normalizeTumblrConfig(config);
  if (platform === 'REDDIT') return normalizeRedditConfig(config);
  if (platform === 'SNAPCHAT') return normalizeSnapchatConfig(config);
  if (platform === 'WORDPRESS') return normalizeWordPressConfig(config);

  if (platform === 'INSTAGRAM') {
    return definedEntries({
      ...config,
      shareToStory: configBoolean(config.shareToStory, 'INSTAGRAM shareToStory'),
      collaborators: normalizeCollaborators(config.collaborators),
      userTags: normalizeUserTags(config.userTags),
      aiGenerated: configBoolean(config.aiGenerated, 'INSTAGRAM aiGenerated'),
      audio: normalizeInstagramAudio(config.audio),
    });
  }

  if (platform === 'YOUTUBE') {
    return definedEntries({
      ...config,
      aiGenerated: configBoolean(config.aiGenerated, 'YOUTUBE aiGenerated'),
      defaultAudioLanguage: normalizeYouTubeLanguage(config.defaultAudioLanguage, 'defaultAudioLanguage'),
      ...normalizeYouTubeCaption(config),
      scheduleOnYouTube: configBoolean(config.scheduleOnYouTube, 'YOUTUBE scheduleOnYouTube'),
    });
  }

  if (platform === 'FACEBOOK') {
    const textFormatPresetId = configString(config.textFormatPresetId, 'FACEBOOK textFormatPresetId')?.trim();
    if (textFormatPresetId !== undefined && !FACEBOOK_PRESET_ID.test(textFormatPresetId)) {
      throw configError(
        `Facebook text background id must be 1 to 20 digits, got "${textFormatPresetId}".`,
        'For example 106018623298955 (solid purple)'
      );
    }
    const carouselCards = normalizeCarouselCards(config.carouselCards);
    const rawLayout = configString(config.imageLayout, 'FACEBOOK imageLayout');
    const imageLayout =
      rawLayout === undefined
        ? carouselCards?.length
          ? 'CAROUSEL'
          : undefined
        : pickEnum(rawLayout, FACEBOOK_IMAGE_LAYOUTS, 'Facebook image layout', ExitCode.VALIDATION);
    if (imageLayout === 'GRID' && carouselCards?.length) {
      throw configError(
        'Facebook carousel cards need imageLayout CAROUSEL, not GRID.',
        'Drop the cards for a photo grid, or set imageLayout to CAROUSEL'
      );
    }
    return definedEntries({
      ...config,
      shareToStory: configBoolean(config.shareToStory, 'FACEBOOK shareToStory'),
      textFormatPresetId,
      imageLayout,
      carouselCards,
      aiGenerated: configBoolean(config.aiGenerated, 'FACEBOOK aiGenerated'),
      link: normalizeHttpLink(config.link, 'Facebook', LINK_CARD_MAX_LENGTH),
    });
  }

  if (platform === 'LINKEDIN') {
    return definedEntries({ ...config, link: normalizeHttpLink(config.link, 'LinkedIn', LINK_CARD_MAX_LENGTH) });
  }

  if (platform === 'PINTEREST') {
    const boardId = configString(config.boardId, 'PINTEREST boardId')?.trim() || undefined;
    const boardName = normalizePinterestName(config.boardName, 'boardName', 'board');
    if (boardId !== undefined && boardName !== undefined) {
      throw configError(
        'Pass boardId or boardName for a Pinterest account, not both.',
        'Keep boardId to pick the board by id, or boardName to pick it by name'
      );
    }
    const boardSectionId = configString(config.boardSectionId, 'PINTEREST boardSectionId')?.trim() || undefined;
    const boardSectionName = normalizePinterestName(config.boardSectionName, 'boardSectionName', 'board section');
    if (boardSectionId !== undefined && boardSectionName !== undefined) {
      throw configError(
        'Pass boardSectionId or boardSectionName for a Pinterest account, not both.',
        'Keep boardSectionId to pick the section by id, or boardSectionName to pick it by name'
      );
    }
    return definedEntries({
      ...config,
      boardId,
      boardName,
      boardSectionId,
      boardSectionName,
      aiGenerated: configBoolean(config.aiGenerated, 'PINTEREST aiGenerated'),
      aiGeneratedPerson: configBoolean(config.aiGeneratedPerson, 'PINTEREST aiGeneratedPerson'),
    });
  }

  if (platform === 'THREADS') {
    return definedEntries({
      ...config,
      aiGenerated: configBoolean(config.aiGenerated, 'THREADS aiGenerated'),
      topicTag: normalizeThreadsTopicTag(config.topicTag),
    });
  }

  if (platform === 'TWITTER') {
    return definedEntries({ ...config, aiGenerated: configBoolean(config.aiGenerated, 'TWITTER aiGenerated') });
  }

  return config;
}

const extraError = (context: string, message: string, hint?: string): CliError =>
  new CliError(`${context}${message}`, { exitCode: ExitCode.VALIDATION, hint });

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const graphemeCount = (text: string): number => [...graphemeSegmenter.segment(text)].length;

function buildThreadReplies(
  platform: PlatformType,
  replies: readonly ThreadReplyInput[],
  firstCommentPlatforms: readonly string[],
  context: string
): PlatformThreadReplies {
  if (!(THREAD_PLATFORMS as readonly string[]).includes(platform)) {
    throw extraError(context, `${platform} has no threads.`, `Threads work on ${THREAD_PLATFORMS.join(', ')}`);
  }
  if (replies.length > THREAD_MAX_REPLIES) {
    throw extraError(context, `The ${platform} thread has ${replies.length} replies; the limit is ${THREAD_MAX_REPLIES}.`);
  }
  if (replies.length > 0 && firstCommentPlatforms.includes(platform)) {
    throw extraError(
      context,
      `${platform} has both a first comment and a thread.`,
      'Drop the first comment, or make it the first reply of the thread'
    );
  }

  const limit = THREAD_REPLY_MAX_LENGTH[platform];
  const texts = replies.map(({ text, media }, index) => {
    const position = `Reply ${index + 1} of the ${platform} thread`;
    const trimmed = text.trim();
    if (trimmed === '' && media.length === 0) throw extraError(context, `${position} has neither text nor images.`);
    if (limit !== undefined && graphemeCount(trimmed) > limit) {
      throw extraError(context, `${position} is ${graphemeCount(trimmed)} characters; the limit is ${limit}.`);
    }
    if (media.length > THREAD_REPLY_MAX_IMAGES) {
      throw extraError(context, `${position} has ${media.length} images; the limit is ${THREAD_REPLY_MAX_IMAGES}.`);
    }
    const notImage = media.find((reference) => !guessMimeType(reference).startsWith('image/'));
    if (notImage !== undefined) {
      throw extraError(context, `${position} can only carry images, not ${notImage}.`, 'Use JPEG, PNG, GIF or WebP images');
    }
    return trimmed;
  });

  const withImages = replies.some(({ media }) => media.length > 0);
  return { platform, texts, ...(withImages ? { mediaUrls: replies.map(({ media }) => [...media]) } : {}) };
}

function firstCommentImages(platform: PlatformType, media: readonly string[], context: string): string[] {
  const references = media.map((reference) => reference.trim()).filter((reference) => reference !== '');
  if (references.length === 0) return [];
  const limit = FIRST_COMMENT_MAX_IMAGES[platform];
  if (limit === undefined) {
    throw extraError(
      context,
      `${platform} first comments take no images.`,
      `Images work on ${Object.entries(FIRST_COMMENT_MAX_IMAGES)
        .map(([name, max]) => `${name} (${max})`)
        .join(', ')}`
    );
  }
  if (references.length > limit) {
    throw extraError(context, `The ${platform} first comment has ${references.length} images; the limit is ${limit}.`);
  }
  const notImage = references.find((reference) => !guessMimeType(reference).startsWith('image/'));
  if (notImage !== undefined) {
    throw extraError(context, `A first comment can only carry images, not ${notImage}.`, 'Use JPEG, PNG, GIF or WebP images');
  }
  return references;
}

export const firstCommentMediaReferences = (entries: readonly PlatformFirstComment[] = []): string[] =>
  entries.flatMap((entry) => entry.mediaUrls ?? []);

export const withFirstCommentMediaUrls = (entries: readonly PlatformFirstComment[], urls: ReadonlyMap<string, string>): PlatformFirstComment[] =>
  entries.map((entry) => (entry.mediaUrls ? { ...entry, mediaUrls: entry.mediaUrls.map((reference) => urls.get(reference) ?? reference) } : entry));

export const threadReplyMediaReferences = (entries: readonly PlatformThreadReplies[] = []): string[] =>
  entries.flatMap((entry) => entry.mediaUrls?.flat() ?? []);

export const withThreadReplyMediaUrls = (entries: readonly PlatformThreadReplies[], urls: ReadonlyMap<string, string>): PlatformThreadReplies[] =>
  entries.map((entry) =>
    entry.mediaUrls ? { ...entry, mediaUrls: entry.mediaUrls.map((media) => media.map((reference) => urls.get(reference) ?? reference)) } : entry
  );

export const platformMediaReferences = (entries: readonly PlatformMedia[] = []): string[] => entries.flatMap((entry) => entry.mediaUrls);

export const withPlatformMediaUrls = (entries: readonly PlatformMedia[], urls: ReadonlyMap<string, string>): PlatformMedia[] =>
  entries.map((entry) => ({ ...entry, mediaUrls: entry.mediaUrls.map((reference) => urls.get(reference) ?? reference) }));

function buildPlatformMedia(platform: PlatformType, entry: PlatformMediaInput, context: string): PlatformMedia | undefined {
  const media = entry.media ?? [];
  const alt = entry.alt ?? [];
  if (media.length === 0) {
    if (alt.length === 0) return undefined;
    throw extraError(context, `${platform} has alt text but no media of its own.`, `Give ${platform} its own media, or drop its alt text`);
  }
  if (media.some((reference) => reference.trim() === '')) {
    throw extraError(context, `${platform} has an empty media entry.`);
  }
  if (media.some((reference) => /^data:/i.test(reference.trim()))) {
    throw extraError(context, `${platform} media cannot be a data URI.`, 'Pass a file path or an https URL');
  }
  if (alt.length > media.length) {
    throw extraError(
      context,
      `${platform} has ${alt.length} alt texts for ${media.length} media file(s).`,
      'Give one alt text per file, in the same order'
    );
  }
  const tooLong = alt.findIndex((text) => text.length > MEDIA_ALT_TEXT_MAX_LENGTH);
  if (tooLong !== -1) {
    throw extraError(
      context,
      `Alt text ${tooLong + 1} of ${platform} is ${alt[tooLong]?.length} characters; the limit is ${MEDIA_ALT_TEXT_MAX_LENGTH}.`
    );
  }
  return {
    platform,
    mediaUrls: media.map((reference) => reference.trim()),
    ...(alt.length > 0 ? { mediaAltTexts: [...alt] } : {}),
  };
}

/** Builds firstComments, threadReplies, platformThumbnails, platformAspectRatios and platformMedia, refusing what the API would 400 on. */
export function buildPlatformExtras(input: PostInput, context = ''): PlatformExtras {
  const extras: PlatformExtras = {};

  for (const [rawPlatform, rawText] of Object.entries(input.firstComments ?? {})) {
    const platform = rawPlatform as PlatformType;
    const limit = FIRST_COMMENT_MAX_LENGTH[platform];
    const text = (rawText ?? '').trim();
    if (limit === undefined) {
      throw extraError(context, `${platform} has no first comment.`, `First comments work on ${Object.keys(FIRST_COMMENT_MAX_LENGTH).join(', ')}`);
    }
    if (text === '') throw extraError(context, `The ${platform} first comment is empty.`);
    if (text.length > limit) {
      throw extraError(context, `The ${platform} first comment is ${text.length} characters; the limit is ${limit}.`);
    }
    const delayMinutes = input.firstCommentDelays?.[platform];
    const media = firstCommentImages(platform, input.firstCommentMedia?.[platform] ?? [], context);
    extras.firstComments = [
      ...(extras.firstComments ?? []),
      {
        platform,
        text,
        ...(delayMinutes === undefined ? {} : { delayMinutes }),
        ...(media.length > 0 ? { mediaUrls: media } : {}),
      },
    ];
  }

  for (const platform of Object.keys(input.firstCommentMedia ?? {})) {
    if (input.firstComments?.[platform as PlatformType] === undefined) {
      throw extraError(
        context,
        `${platform} has first comment images but no first comment.`,
        `A first comment needs text too: add --first-comment "${platform}=…"`
      );
    }
  }

  for (const [rawPlatform, delayMinutes] of Object.entries(input.firstCommentDelays ?? {})) {
    const platform = rawPlatform as PlatformType;
    if (input.firstComments?.[platform] === undefined) {
      throw extraError(context, `${platform} has a first comment delay but no first comment.`, 'Set the delay next to the comment it applies to');
    }
    if (delayMinutes === undefined || !Number.isInteger(delayMinutes) || delayMinutes < 0 || delayMinutes > FIRST_COMMENT_MAX_DELAY_MINUTES) {
      throw extraError(
        context,
        `The ${platform} first comment delay must be a whole number of minutes from 0 to ${FIRST_COMMENT_MAX_DELAY_MINUTES} (7 days).`
      );
    }
  }

  const firstCommentPlatforms = Object.keys(input.firstComments ?? {});
  for (const [platform, replies] of Object.entries(input.threadReplies ?? {})) {
    extras.threadReplies = [
      ...(extras.threadReplies ?? []),
      buildThreadReplies(platform as PlatformType, replies ?? [], firstCommentPlatforms, context),
    ];
  }

  for (const [rawPlatform, thumbnail] of Object.entries(input.platformThumbnails ?? {})) {
    const platform = rawPlatform as PlatformType;
    const kind = THUMBNAIL_KIND_BY_PLATFORM[platform];
    const { thumbnailUrl, thumbnailTimestampMs } = thumbnail ?? {};
    if (!kind) {
      throw extraError(
        context,
        `${platform} takes no thumbnail.`,
        `Per-platform thumbnails work on ${Object.keys(THUMBNAIL_KIND_BY_PLATFORM).join(', ')}`
      );
    }
    if (thumbnailUrl === undefined && thumbnailTimestampMs === undefined) {
      throw extraError(context, `The ${platform} thumbnail needs an image or a frame.`);
    }
    if (kind === 'frame' && thumbnailUrl !== undefined) {
      throw extraError(context, `${platform} takes a video frame as its thumbnail, not an image.`, 'Pass the frame in milliseconds instead');
    }
    if (kind === 'image' && thumbnailUrl === undefined) {
      throw extraError(context, `${platform} takes an image as its thumbnail, not a video frame.`, 'Pass an https URL instead');
    }
    extras.platformThumbnails = [
      ...(extras.platformThumbnails ?? []),
      {
        platform,
        ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
        ...(thumbnailTimestampMs !== undefined && kind !== 'image' ? { thumbnailTimestampMs } : {}),
      },
    ];
  }

  for (const [rawPlatform, aspect] of Object.entries(input.platformAspectRatios ?? {})) {
    const platform = rawPlatform as PlatformType;
    const allowed = ASPECT_RATIOS_BY_PLATFORM[platform];
    if (!allowed) {
      throw extraError(
        context,
        `${platform} has no aspect ratio choice.`,
        `Aspect ratios work on ${Object.keys(ASPECT_RATIOS_BY_PLATFORM).join(', ')}`
      );
    }
    if (!aspect?.aspectRatio) {
      throw extraError(context, `A ${platform} fit needs an aspect ratio for ${platform} too.`);
    }
    if (!allowed.includes(aspect.aspectRatio)) {
      throw extraError(context, `${platform} takes ${allowed.join(', ')}, not ${aspect.aspectRatio}.`);
    }
    extras.platformAspectRatios = [
      ...(extras.platformAspectRatios ?? []),
      { platform, aspectRatio: aspect.aspectRatio, ...(aspect.fit ? { fit: aspect.fit } : {}) },
    ];
  }

  for (const [platform, entry] of Object.entries(input.platformMedia ?? {})) {
    const built = buildPlatformMedia(platform as PlatformType, entry ?? {}, context);
    if (built) extras.platformMedia = [...(extras.platformMedia ?? []), built];
  }

  return extras;
}

type MediaKind = 'image' | 'video' | 'document';

const MEDIA_KIND_BY_CONTENT_TYPE: Partial<Record<ContentType, MediaKind>> = {
  IMAGE: 'image',
  VIDEO: 'video',
  DOCUMENT: 'document',
};

function knownMediaKind(reference: string): MediaKind | undefined {
  const mimeType = guessMimeType(reference);
  if (isImageOrVideoReference(reference)) return mimeType.startsWith('video/') ? 'video' : 'image';
  return isDocumentMimeType(mimeType) ? 'document' : undefined;
}

function assertPlatformMediaFitsPost(entry: PlatformMedia, contentType: ContentType, context: string): void {
  const { platform, mediaUrls } = entry;
  if (contentType === 'TEXT') {
    throw extraError(context, `A TEXT post takes no media, so ${platform} cannot have its own.`);
  }
  if (contentType === 'CAROUSEL') {
    if (mediaUrls.length < 2) {
      throw extraError(context, `${platform} media for a CAROUSEL post needs two or more items, got ${mediaUrls.length}.`);
    }
    const document = mediaUrls.find((reference) => knownMediaKind(reference) === 'document');
    if (document !== undefined) throw extraError(context, `A CAROUSEL takes images and videos, not ${document}.`);
    return;
  }
  const expected = MEDIA_KIND_BY_CONTENT_TYPE[contentType];
  if (mediaUrls.length !== 1) {
    throw extraError(context, `${platform} media for a ${contentType} post needs exactly one ${expected}, got ${mediaUrls.length} items.`);
  }
  const kind = knownMediaKind(mediaUrls[0] ?? '');
  if (kind !== undefined && kind !== expected) {
    throw extraError(context, `${platform} media for a ${contentType} post must be a ${expected}, not a ${kind}.`);
  }
}

export function assertExtrasFitPost(
  extras: PlatformExtras,
  contentType: ContentType,
  platforms: readonly PlatformType[] | undefined,
  context = ''
): void {
  if (extras.platformThumbnails?.length && contentType !== 'VIDEO') {
    throw extraError(context, 'Per-platform thumbnails only apply to VIDEO posts.');
  }
  if (extras.platformAspectRatios?.length && contentType !== 'IMAGE' && contentType !== 'CAROUSEL') {
    throw extraError(context, 'Per-platform aspect ratios only apply to IMAGE and CAROUSEL posts.');
  }
  for (const entry of extras.platformMedia ?? []) assertPlatformMediaFitsPost(entry, contentType, context);
  if (!platforms) return;
  const entries = [
    ...(extras.firstComments ?? []),
    ...(extras.threadReplies ?? []).filter((entry) => entry.texts.length > 0),
    ...(extras.platformThumbnails ?? []),
    ...(extras.platformAspectRatios ?? []),
    ...(extras.platformMedia ?? []),
  ];
  const stray = entries.find((entry) => !platforms.includes(entry.platform));
  if (stray) {
    throw extraError(
      context,
      `This post does not go to ${stray.platform}, so its ${stray.platform} options cannot be sent.`,
      `Add a ${stray.platform} account with --account <id>`
    );
  }
}

function validateRequiredConfigs(body: CreatePostRequest | UpdatePostRequest): void {
  const platforms = body.platforms ?? [];

  if (platforms.includes('REDDIT')) {
    const configs = body.redditConfigs ?? [];
    if (configs.length === 0 || configs.some((config) => config.target !== 'PROFILE' && !config.subreddit)) {
      throw new CliError('Reddit needs a subreddit.', {
        exitCode: ExitCode.VALIDATION,
        hint: "Add --reddit-subreddit <name>, or --reddit-target PROFILE to post to the account's own profile. List an account's subreddits with: adaptlypost accounts reddit-subreddits <id>",
      });
    }
    if (configs.some((config) => !config.title)) {
      throw new CliError('Reddit needs a title.', {
        exitCode: ExitCode.VALIDATION,
        hint: `Add --reddit-title <title>, up to ${REDDIT_TITLE_MAX_LENGTH} characters`,
      });
    }
  }

  if (platforms.includes('TIKTOK')) {
    const missing = (body.tiktokConfigs ?? []).some((config) => !config.privacyLevel);
    if ((body.tiktokConfigs ?? []).length === 0 || missing) {
      throw new CliError('TikTok needs a privacy level.', {
        exitCode: ExitCode.VALIDATION,
        hint: 'Add --tiktok-privacy PUBLIC_TO_EVERYONE (or SELF_ONLY, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR)',
      });
    }
  }
}

const DOCUMENT_FILE_MESSAGE = 'A document post needs exactly one PDF, PPT, PPTX, DOC or DOCX file in mediaUrls';

/** Catches the API's DOCUMENT 400s before the request is sent. */
export function validateDocumentPost(body: CreatePostRequest | UpdatePostRequest, checkMedia = true): void {
  const mediaUrls = body.mediaUrls ?? [];
  const documents = mediaUrls.filter((url) => isDocumentMimeType(guessMimeType(url)));

  if (body.contentType !== 'DOCUMENT') {
    if (documents.length > 0) {
      throw new CliError('Document files can only be posted with the DOCUMENT content type.', {
        exitCode: ExitCode.VALIDATION,
        hint: 'Pass --type DOCUMENT and post to LinkedIn only',
      });
    }
    return;
  }

  const other = (body.platforms ?? []).find((platform) => platform !== 'LINKEDIN');
  if (other) {
    throw new CliError(`${other} does not support DOCUMENT posts.`, {
      exitCode: ExitCode.VALIDATION,
      hint: 'DOCUMENT is LinkedIn only; post the file to LINKEDIN alone',
    });
  }

  if (checkMedia && (mediaUrls.length !== 1 || isImageOrVideoReference(mediaUrls[0] ?? ''))) {
    throw new CliError(`${DOCUMENT_FILE_MESSAGE}.`, { exitCode: ExitCode.VALIDATION });
  }
}

type RoutedPostRequest = CreatePostRequest & Required<Pick<CreatePostRequest, 'platforms'>>;

function buildRecurrence(input: PostInput, body: RoutedPostRequest): Recurrence | undefined {
  const recurrence = input.recurrence;
  if (!recurrence || Object.values(recurrence).every((value) => value === undefined)) return undefined;

  if (!recurrence.frequency) {
    throw new CliError('Choose how often the post repeats.', {
      exitCode: ExitCode.USAGE,
      hint: 'Pass --repeat DAILY, WEEKLY, MONTHLY or YEARLY, or set repeat: in the frontmatter',
    });
  }

  if (body.saveAsDraft) {
    throw new CliError('A recurring post cannot be saved as a draft. Schedule it instead.', {
      exitCode: ExitCode.VALIDATION,
    });
  }

  if (!body.scheduledAt) {
    throw new CliError('Pick a future date and time for the first post of a recurring series.', {
      exitCode: ExitCode.USAGE,
      hint: 'Pass --at, for example --at "tomorrow 09:00". The first post sets the time of day',
    });
  }

  if (recurrence.endsOn !== undefined && recurrence.maxOccurrences !== undefined) {
    throw new CliError('Choose either an end date or a number of posts, not both.', {
      exitCode: ExitCode.VALIDATION,
    });
  }

  if (recurrence.weekdays?.length && recurrence.frequency !== 'WEEKLY') {
    throw new CliError('Weekdays only apply to a weekly repeat.', {
      exitCode: ExitCode.VALIDATION,
      hint: 'Pass --repeat WEEKLY, or drop --on',
    });
  }

  if (body.platforms.includes('TIKTOK')) {
    throw new CliError('TIKTOK posts cannot repeat. Remove the account or turn off repeat.', {
      exitCode: ExitCode.VALIDATION,
    });
  }

  if (recurrence.endsOn !== undefined && recurrence.endsOn < formatDate(new Date(body.scheduledAt), body.timezone)) {
    throw new CliError('The end date must be on or after the first post.', {
      exitCode: ExitCode.VALIDATION,
    });
  }

  const built: Recurrence = { frequency: recurrence.frequency };
  if (recurrence.interval !== undefined) built.interval = recurrence.interval;
  if (recurrence.weekdays?.length) built.weekdays = [...new Set(recurrence.weekdays)];
  if (recurrence.endsOn !== undefined) built.endsOn = recurrence.endsOn;
  if (recurrence.maxOccurrences !== undefined) built.maxOccurrences = recurrence.maxOccurrences;

  return built;
}

function queueFields(input: PostInput): Pick<CreatePostRequest, 'queueId' | 'queuePosition'> {
  if (input.queueId === undefined) {
    if (input.queuePosition === undefined) return {};
    throw new CliError('A queue position needs a queue.', {
      exitCode: ExitCode.USAGE,
      hint: 'Pass --queue <id> too. List the queues with: adaptlypost queues list',
    });
  }
  if (input.at !== undefined) {
    throw new CliError('Pass --at or --queue, not both.', {
      exitCode: ExitCode.USAGE,
      hint: "A queued post takes the queue's next free time",
    });
  }
  if (input.draft) {
    throw new CliError('A draft does not join a queue.', {
      exitCode: ExitCode.USAGE,
      hint: 'Drop --draft, or queue the draft later with: adaptlypost post publish <id> --queue <queueId>',
    });
  }
  if (input.recurrence) {
    throw new CliError('A recurring post does not join a queue.', {
      exitCode: ExitCode.USAGE,
      hint: 'Drop --queue, or drop the repeat flags',
    });
  }
  return input.queuePosition === undefined ? { queueId: input.queueId } : { queueId: input.queueId, queuePosition: input.queuePosition };
}

function assertEveryPlatformHasAccount(routing: TargetRouting): void {
  const missing = routing.platforms.filter((platform) => !routing.connectionsByPlatform.has(platform));
  if (missing.length === 0) return;

  throw new CliError(`No account to post to on ${missing.join(', ')}.`, {
    exitCode: ExitCode.USAGE,
    hint: 'Pass --account <id> for every platform. List them with: adaptlypost accounts list',
  });
}

export function buildTargets(input: PostInput, accounts: SocialAccount[]): { platforms: PlatformType[]; targets: PostTargets } {
  const routing = routeAccounts(input.accounts ?? [], input.platforms ?? [], accounts);

  return {
    platforms: routing.platforms,
    targets: {
      ...routing.targets,
      ...buildConfigs(input, routing),
      ...publishManuallyTargets(input.publishManually, routing, accounts),
    },
  };
}

export function buildPostBody(input: PostInput, options: BuildPostBodyOptions): CreatePostRequest {
  const routing = routeAccounts(input.accounts ?? [], input.platforms ?? [], options.accounts);

  if (options.requireTargets !== false) {
    if (routing.platforms.length === 0) {
      throw new CliError('No platform to post to.', {
        exitCode: ExitCode.USAGE,
        hint: 'Pass --account <id> (repeatable). List them with: adaptlypost accounts list',
      });
    }
    assertEveryPlatformHasAccount(routing);
  }

  const mediaUrls = options.mediaUrls ?? input.media ?? [];
  const contentType = input.contentType ?? inferContentTypeFromReferences(mediaUrls);

  const platformTexts: PlatformText[] = Object.entries(input.platformTexts ?? {}).map(([platform, text]) => ({
    platform: platform as PlatformType,
    text,
  }));

  const body: RoutedPostRequest = {
    platforms: routing.platforms,
    contentType,
    timezone: input.timezone ?? 'UTC',
    ...routing.targets,
    ...buildConfigs(input, routing),
    ...publishManuallyTargets(input.publishManually, routing, options.accounts),
  };

  if (input.text !== undefined) body.text = input.text;
  if (input.at !== undefined) body.scheduledAt = input.at;
  if (input.draft) body.saveAsDraft = true;
  if (mediaUrls.length > 0) body.mediaUrls = mediaUrls;
  if (mediaUrls.length > 0 && input.alt?.length) body.mediaAltTexts = input.alt;
  if (input.thumbnail !== undefined) body.thumbnailUrl = input.thumbnail;
  if (input.thumbnailMs !== undefined) body.thumbnailTimestampMs = input.thumbnailMs;
  if (platformTexts.length > 0) body.platformTexts = platformTexts;
  if (input.twitterKeepLinks !== undefined) body.twitterKeepLinks = input.twitterKeepLinks;
  if (input.labels?.length) body.labelIds = input.labels;
  Object.assign(body, queueFields(input));

  const extras = buildPlatformExtras(input);
  Object.assign(body, extras);
  if (options.requireContent !== false) assertExtrasFitPost(extras, contentType, routing.platforms);

  if (options.requireContent !== false && !body.text && mediaUrls.length === 0) {
    throw new CliError('A post needs text or media.', {
      exitCode: ExitCode.VALIDATION,
      hint: 'Pass --text, --file, or --media',
    });
  }

  validateDocumentPost(body, options.requireContent !== false || mediaUrls.length > 0);

  const recurrence = buildRecurrence(input, body);
  if (recurrence) body.recurrence = recurrence;

  if (!input.draft) validateRequiredConfigs(body);

  return body;
}
