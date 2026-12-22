import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ExitCode } from '../../src/core/exit-codes.js';
import type { PinterestBoard, SocialAccount } from '../../src/api/types.js';
import {
  CONFIG_KEYS,
  assertConfigKeys,
  buildPlatformExtras,
  buildPostBody,
  buildTargets,
  inferContentType,
  inspectLocalMedia,
  mergePostInput,
  normalizeConfig,
  parseFrontmatter,
  parsePostInput,
  parseScalar,
  pickPinterestBoard,
  sniffMimeType,
  type FrontmatterMap,
} from '../../src/commands/post-input.js';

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
    id: 'fb_page_91c',
    platform: 'FACEBOOK',
    displayName: 'Acme Page',
    username: '',
    avatarUrl: '',
    status: 'active',
    pageId: '102938',
  },
  {
    id: 'tt_77aa',
    platform: 'TIKTOK',
    displayName: 'Acme',
    username: 'acme',
    avatarUrl: '',
    status: 'active',
  },
];

const moreAccounts: SocialAccount[] = [
  ...accounts,
  {
    id: 'tg_1',
    platform: 'TELEGRAM',
    displayName: 'Acme News',
    username: '',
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
    id: 'sc_1',
    platform: 'SNAPCHAT',
    displayName: 'Acme',
    username: '',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'sc_2',
    platform: 'SNAPCHAT',
    displayName: 'Acme Labs',
    username: '',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'dc_1',
    platform: 'DISCORD',
    displayName: 'Kawa Studio #news',
    username: '',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'dc_2',
    platform: 'DISCORD',
    displayName: 'Kawa Studio #workshops',
    username: '',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'gbp_1',
    platform: 'GOOGLE_BUSINESS',
    displayName: 'Acme Bakery, Main St',
    username: '',
    avatarUrl: '',
    status: 'active',
  },
  {
    id: 'ig_1',
    platform: 'INSTAGRAM',
    displayName: 'Acme',
    username: 'acme.ig',
    avatarUrl: '',
    status: 'active',
    supportsInstagramAudio: true,
  },
];

const exitCodeOf = (run: () => unknown): number => {
  try {
    run();
  } catch (error) {
    return (error as { exitCode: number }).exitCode;
  }
  throw new Error('expected a throw');
};

describe('parseScalar', () => {
  it('reads quoted strings, numbers, booleans and null', () => {
    expect(parseScalar('"hello world"')).toBe('hello world');
    expect(parseScalar("'it''s here'")).toBe("it's here");
    expect(parseScalar('42')).toBe(42);
    expect(parseScalar('-1.5')).toBe(-1.5);
    expect(parseScalar('true')).toBe(true);
    expect(parseScalar('no')).toBe(false);
    expect(parseScalar('~')).toBeNull();
  });

  it('keeps ISO dates as strings', () => {
    expect(parseScalar('2026-09-20T09:00:00Z')).toBe('2026-09-20T09:00:00Z');
    expect(parseScalar('2026-09-20')).toBe('2026-09-20');
  });

  it('reads inline arrays', () => {
    expect(parseScalar('[TWITTER, LINKEDIN]')).toEqual(['TWITTER', 'LINKEDIN']);
    expect(parseScalar('["a, b", 3]')).toEqual(['a, b', 3]);
  });

  it('drops trailing comments outside quotes', () => {
    expect(parseScalar('acme.com # the site')).toBe('acme.com');
    expect(parseScalar('"acme # one"')).toBe('acme # one');
  });
});

describe('parseFrontmatter', () => {
  it('returns the whole source as the body when there is no frontmatter', () => {
    const { data, body } = parseFrontmatter('Just text.\n');
    expect(data).toEqual({});
    expect(body).toBe('Just text.\n');
  });

  it('reads dash lists, nested maps and block scalars', () => {
    const source = [
      '---',
      'platforms:',
      '  - TWITTER',
      '  - LINKEDIN',
      'count: 3',
      'linkedin:',
      '  text: |',
      '    first line',
      '    second line',
      '  visibility: PUBLIC',
      '---',
      'Body text.',
      '',
    ].join('\n');

    const { data, body } = parseFrontmatter(source);

    expect(data.platforms).toEqual(['TWITTER', 'LINKEDIN']);
    expect(data.count).toBe(3);
    expect(data.linkedin).toEqual({
      text: 'first line\nsecond line\n',
      visibility: 'PUBLIC',
    });
    expect(body.trim()).toBe('Body text.');
  });

  it('reads a dash list of key blocks, and keeps a URL item a string', () => {
    const source = [
      '---',
      'facebook:',
      '  carouselCards:',
      '    - link: https://acme.test/shoes',
      '      title: Shoes',
      '      description: "Spring range: 20% off"',
      '    - link: https://acme.test/bags',
      '    - https://acme.test/hats',
      '  imageLayout: CAROUSEL',
      '---',
      'Body',
    ].join('\n');

    expect(parseFrontmatter(source).data.facebook).toEqual({
      carouselCards: [
        { link: 'https://acme.test/shoes', title: 'Shoes', description: 'Spring range: 20% off' },
        { link: 'https://acme.test/bags' },
        'https://acme.test/hats',
      ],
      imageLayout: 'CAROUSEL',
    });
  });

  it('keeps every other dash list item a string, even when it looks like a key', () => {
    const source = ['---', 'altTexts:', '  - Before: a dog', '  - After: a cat', '---', 'Body'].join('\n');

    expect(parseFrontmatter(source).data.altTexts).toEqual(['Before: a dog', 'After: a cat']);
  });

  it('refuses frontmatter that is never closed', () => {
    expect(exitCodeOf(() => parseFrontmatter('---\nplatforms: [TWITTER]\nno end'))).toBe(ExitCode.VALIDATION);
  });
});

describe('parsePostInput', () => {
  const source = [
    '---',
    'platforms: [TWITTER, LINKEDIN]',
    'accounts: [tw_4d1b, li_22aa]',
    'at: 2026-09-20T09:00:00Z',
    'timezone: Europe/Berlin',
    'media: [./hero.png]',
    'linkedin:',
    '  text: |',
    '    A longer version for LinkedIn.',
    '---',
    'Shipping the CLI today.',
    '',
  ].join('\n');

  it('maps frontmatter onto the post input and takes the body as text', () => {
    const input = parsePostInput(source);

    expect(input.platforms).toEqual(['TWITTER', 'LINKEDIN']);
    expect(input.accounts).toEqual(['tw_4d1b', 'li_22aa']);
    expect(input.at).toBe('2026-09-20T09:00:00Z');
    expect(input.timezone).toBe('Europe/Berlin');
    expect(input.media).toEqual(['./hero.png']);
    expect(input.text).toBe('Shipping the CLI today.');
    expect(input.platformTexts?.LINKEDIN).toBe('A longer version for LinkedIn.\n');
  });

  it('keeps each alt text whole, commas included', () => {
    const input = parsePostInput(['---', 'media: [./a.png, ./b.png]', 'alt: ["A red bike, parked", "A blue door"]', '---', 'Body'].join('\n'));

    expect(input.alt).toEqual(['A red bike, parked', 'A blue door']);
  });

  it('turns the non-text keys of a platform block into its config', () => {
    const input = parsePostInput(['---', 'tiktok:', '  privacyLevel: SELF_ONLY', '  title: Demo', '---', 'Body'].join('\n'));

    expect(input.platformConfigs?.TIKTOK).toEqual({ privacyLevel: 'SELF_ONLY', title: 'Demo' });
  });

  it('maps every document title alias onto the LinkedIn config', () => {
    for (const key of ['documentTitle', 'document-title', 'document_title', 'linkedinDocumentTitle']) {
      const input = parsePostInput(['---', `${key}: Q3 results`, '---', 'Body'].join('\n'));
      expect(input.platformConfigs?.LINKEDIN).toEqual({ documentTitle: 'Q3 results' });
    }
  });

  it('merges the document title key with a linkedin block, in either order', () => {
    const before = parsePostInput(['---', 'documentTitle: Deck', 'linkedin:', '  text: Long', '  other: 1', '---', 'Body'].join('\n'));
    const after = parsePostInput(['---', 'linkedin:', '  documentTitle: Block', 'type: DOCUMENT', 'document-title: Deck', '---', 'Body'].join('\n'));

    expect(before.platformConfigs?.LINKEDIN).toEqual({ documentTitle: 'Deck', other: 1 });
    expect(before.platformTexts?.LINKEDIN).toBe('Long');
    expect(after.platformConfigs?.LINKEDIN).toEqual({ documentTitle: 'Deck' });
    expect(after.contentType).toBe('DOCUMENT');
  });

  it('maps the repeat keys onto the recurrence', () => {
    const input = parsePostInput(['---', 'repeat: weekly', 'every: 2', 'on: [mon, THURSDAY]', 'until: 2026-12-31', '---', 'Body'].join('\n'));

    expect(input.recurrence).toEqual({
      frequency: 'WEEKLY',
      interval: 2,
      weekdays: ['MONDAY', 'THURSDAY'],
      endsOn: '2026-12-31',
    });
  });

  it('accepts the API names of the repeat keys and a dash list of weekdays', () => {
    const input = parsePostInput(
      ['---', 'frequency: WEEKLY', 'interval: 1', 'weekdays:', '  - TUESDAY', '  - fri', 'maxOccurrences: 10', '---', 'Body'].join('\n')
    );

    expect(input.recurrence).toEqual({
      frequency: 'WEEKLY',
      interval: 1,
      weekdays: ['TUESDAY', 'FRIDAY'],
      maxOccurrences: 10,
    });
  });

  it('refuses weekdays written as one comma-separated string', () => {
    expect(exitCodeOf(() => parsePostInput('---\non: MONDAY, THURSDAY\n---\nBody'))).toBe(ExitCode.VALIDATION);
  });

  it('refuses repeat values outside what the API takes', () => {
    expect(exitCodeOf(() => parsePostInput('---\nrepeat: hourly\n---\nBody'))).toBe(ExitCode.USAGE);
    expect(exitCodeOf(() => parsePostInput('---\nevery: 31\n---\nBody'))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => parsePostInput('---\ncount: 1\n---\nBody'))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => parsePostInput('---\nuntil: 2026-02-30\n---\nBody'))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => parsePostInput('---\nuntil: next week\n---\nBody'))).toBe(ExitCode.VALIDATION);
  });

  it('reads labels as a YAML list and sends them as labelIds', () => {
    const input = parsePostInput(['---', 'labels: [lbl_brand_a, lbl_launch]', '---', 'Body'].join('\n'));

    expect(input.labels).toEqual(['lbl_brand_a', 'lbl_launch']);
    expect(buildPostBody({ ...input, accounts: ['tw_4d1b'] }, { accounts }).labelIds).toEqual(['lbl_brand_a', 'lbl_launch']);
    expect(buildPostBody({ text: 'Body', accounts: ['tw_4d1b'] }, { accounts }).labelIds).toBeUndefined();
  });

  it('refuses an unknown frontmatter key', () => {
    expect(exitCodeOf(() => parsePostInput('---\nnonsense: 1\n---\nBody'))).toBe(ExitCode.VALIDATION);
  });

  it('refuses an unknown platform', () => {
    expect(exitCodeOf(() => parsePostInput('---\nplatforms: [MYSPACE]\n---\nBody'))).toBe(ExitCode.USAGE);
  });
});

describe('mergePostInput', () => {
  it('lets the override win and merges the per-platform maps', () => {
    const merged = mergePostInput(
      {
        text: 'from file',
        platforms: ['TWITTER'],
        platformTexts: { TWITTER: 'a', LINKEDIN: 'b' },
        platformConfigs: { TIKTOK: { privacyLevel: 'SELF_ONLY' } },
      },
      {
        text: 'from flag',
        platformTexts: { TWITTER: 'c' },
        platformConfigs: { TIKTOK: { title: 'Demo' } },
      }
    );

    expect(merged.text).toBe('from flag');
    expect(merged.platforms).toEqual(['TWITTER']);
    expect(merged.platformTexts).toEqual({ TWITTER: 'c', LINKEDIN: 'b' });
    expect(merged.platformConfigs?.TIKTOK).toEqual({ privacyLevel: 'SELF_ONLY', title: 'Demo' });
  });

  it('merges the recurrence field by field and lets an override end replace the base end', () => {
    const merged = mergePostInput(
      { recurrence: { frequency: 'WEEKLY', weekdays: ['MONDAY'], endsOn: '2026-12-31' } },
      { recurrence: { interval: 2, maxOccurrences: 8 } }
    );

    expect(merged.recurrence).toMatchObject({
      frequency: 'WEEKLY',
      interval: 2,
      weekdays: ['MONDAY'],
      maxOccurrences: 8,
    });
    expect(merged.recurrence?.endsOn).toBeUndefined();
  });
});

describe('buildPostBody', () => {
  it('routes each account id into the array for its platform', () => {
    const body = buildPostBody(
      {
        text: 'hello',
        platforms: ['TWITTER', 'LINKEDIN'],
        accounts: ['tw_4d1b', 'li_22aa'],
        timezone: 'Europe/Berlin',
      },
      { accounts }
    );

    expect(body.twitterConnectionIds).toEqual(['tw_4d1b']);
    expect(body.linkedinConnectionIds).toEqual(['li_22aa']);
    expect(body.contentType).toBe('TEXT');
    expect(body.timezone).toBe('Europe/Berlin');
  });

  it('sends alt texts only when the post has media', () => {
    const withMedia = buildPostBody(
      { text: 'hello', accounts: ['tw_4d1b'], alt: ['A red bike'] },
      { accounts, mediaUrls: ['https://cdn.example.com/a.jpg'] }
    );
    const withoutMedia = buildPostBody({ text: 'hello', accounts: ['tw_4d1b'], alt: ['A red bike'] }, { accounts });

    expect(withMedia.mediaAltTexts).toEqual(['A red bike']);
    expect(withoutMedia.mediaAltTexts).toBeUndefined();
  });

  it('routes a Facebook page by its page id into pageIds', () => {
    const body = buildPostBody({ text: 'hello', accounts: ['102938'] }, { accounts });

    expect(body.pageIds).toEqual(['fb_page_91c']);
    expect(body.platforms).toEqual(['FACEBOOK']);
  });

  it('fails with exit 4 on an account that is not in the workspace', () => {
    expect(exitCodeOf(() => buildPostBody({ text: 'hello', accounts: ['nope'] }, { accounts }))).toBe(ExitCode.NOT_FOUND);
  });

  it('infers the content type from the media', () => {
    const body = buildPostBody(
      { text: 'hi', platforms: ['TWITTER'], accounts: ['tw_4d1b'] },
      { accounts, mediaUrls: ['https://cdn/one.jpg', 'https://cdn/two.jpg'] }
    );

    expect(body.contentType).toBe('CAROUSEL');
    expect(body.mediaUrls).toHaveLength(2);
  });

  it('writes platform texts as an array', () => {
    const body = buildPostBody(
      {
        text: 'hi',
        platforms: ['TWITTER'],
        accounts: ['tw_4d1b'],
        platformTexts: { TWITTER: 'short' },
      },
      { accounts }
    );

    expect(body.platformTexts).toEqual([{ platform: 'TWITTER', text: 'short' }]);
  });

  it('builds one config entry per connection of that platform', () => {
    const body = buildPostBody(
      {
        text: 'hi',
        accounts: ['tt_77aa'],
        platformConfigs: { TIKTOK: { privacyLevel: 'SELF_ONLY' } },
      },
      { accounts }
    );

    expect(body.tiktokConfigs).toEqual([{ connectionId: 'tt_77aa', privacyLevel: 'SELF_ONLY' }]);
  });

  it('infers DOCUMENT from one document file and builds linkedinConfigs', () => {
    const body = buildPostBody(
      {
        text: 'Our Q3 report',
        accounts: ['li_22aa'],
        platformConfigs: { LINKEDIN: { documentTitle: 'Q3 report' } },
      },
      { accounts, mediaUrls: ['https://cdn.example.com/q3.pdf'] }
    );

    expect(body.contentType).toBe('DOCUMENT');
    expect(body.platforms).toEqual(['LINKEDIN']);
    expect(body.linkedinConfigs).toEqual([{ connectionId: 'li_22aa', documentTitle: 'Q3 report' }]);
  });

  it('builds twitterConfigs with quoteOf and linkedinConfigs with reshareOf', () => {
    const body = buildPostBody(
      {
        text: 'Worth a read',
        accounts: ['tw_4d1b', 'li_22aa'],
        platformConfigs: {
          TWITTER: { quoteOf: 'https://x.com/acme/status/1850000000000000000' },
          LINKEDIN: { reshareOf: 'urn:li:share:7200000000000000000' },
        },
      },
      { accounts }
    );

    expect(body.twitterConfigs).toEqual([{ connectionId: 'tw_4d1b', quoteOf: 'https://x.com/acme/status/1850000000000000000' }]);
    expect(body.linkedinConfigs).toEqual([{ connectionId: 'li_22aa', reshareOf: 'urn:li:share:7200000000000000000' }]);
  });

  it('refuses an unknown X config key and names the real one', () => {
    expect(() => buildPostBody({ text: 'hi', accounts: ['tw_4d1b'], platformConfigs: { TWITTER: { quote_of: '123' } } }, { accounts })).toThrow(
      /quoteOf/
    );
  });

  it('refuses DOCUMENT on any platform but LinkedIn', () => {
    expect(
      exitCodeOf(() =>
        buildPostBody(
          { text: 'hi', accounts: ['li_22aa', 'tw_4d1b'], contentType: 'DOCUMENT' },
          { accounts, mediaUrls: ['https://cdn.example.com/q3.pdf'] }
        )
      )
    ).toBe(ExitCode.VALIDATION);
  });

  it('refuses DOCUMENT with two files or with an image', () => {
    const post = (mediaUrls: string[]): number =>
      exitCodeOf(() => buildPostBody({ text: 'hi', accounts: ['li_22aa'], contentType: 'DOCUMENT' }, { accounts, mediaUrls }));

    expect(post(['https://cdn/a.pdf', 'https://cdn/b.pdf'])).toBe(ExitCode.VALIDATION);
    expect(post(['https://cdn/a.jpg'])).toBe(ExitCode.VALIDATION);
    expect(post([])).toBe(ExitCode.VALIDATION);
  });

  it('refuses a document file on a post that is not DOCUMENT', () => {
    expect(
      exitCodeOf(() => buildPostBody({ text: 'hi', accounts: ['li_22aa'], contentType: 'IMAGE' }, { accounts, mediaUrls: ['https://cdn/a.pptx'] }))
    ).toBe(ExitCode.VALIDATION);
  });

  it('refuses a LinkedIn document title over 100 characters', () => {
    expect(
      exitCodeOf(() =>
        buildPostBody(
          {
            text: 'hi',
            accounts: ['li_22aa'],
            platformConfigs: { LINKEDIN: { documentTitle: 'x'.repeat(101) } },
          },
          { accounts, mediaUrls: ['https://cdn/a.pdf'] }
        )
      )
    ).toBe(ExitCode.VALIDATION);
  });

  it('refuses TikTok without a privacy level, unless it is a draft', () => {
    expect(exitCodeOf(() => buildPostBody({ text: 'hi', accounts: ['tt_77aa'] }, { accounts }))).toBe(ExitCode.VALIDATION);

    expect(buildPostBody({ text: 'hi', accounts: ['tt_77aa'], draft: true }, { accounts }).saveAsDraft).toBe(true);
  });

  it('sends Pinterest without a board, and the board when one is set', () => {
    const withPinterest: SocialAccount[] = [
      ...accounts,
      { id: 'pin_3c1d', platform: 'PINTEREST', displayName: 'Acme', username: 'acme', avatarUrl: '', status: 'active' },
    ];
    const pin = { text: 'hi', accounts: ['pin_3c1d'], media: ['https://cdn/a.png'] };

    const body = buildPostBody(pin, { accounts: withPinterest });
    expect(body.pinterestConnectionIds).toEqual(['pin_3c1d']);
    expect(body.pinterestConfigs).toBeUndefined();

    expect(buildPostBody({ ...pin, platformConfigs: { PINTEREST: { title: 'Recipe' } } }, { accounts: withPinterest }).pinterestConfigs).toEqual([
      { connectionId: 'pin_3c1d', title: 'Recipe' },
    ]);

    expect(
      buildPostBody({ ...pin, platformConfigs: { PINTEREST: { boardId: '549755885175' } } }, { accounts: withPinterest }).pinterestConfigs
    ).toEqual([{ connectionId: 'pin_3c1d', boardId: '549755885175' }]);

    expect(
      buildPostBody({ ...pin, platformConfigs: { PINTEREST: { boardName: '  Small Living Room Ideas ' } } }, { accounts: withPinterest })
        .pinterestConfigs
    ).toEqual([{ connectionId: 'pin_3c1d', boardName: 'Small Living Room Ideas' }]);
  });

  it('refuses a post with neither text nor media', () => {
    expect(exitCodeOf(() => buildPostBody({ platforms: ['TWITTER'], accounts: ['tw_4d1b'] }, { accounts }))).toBe(ExitCode.VALIDATION);
  });

  it('refuses a post with no platform at all', () => {
    expect(exitCodeOf(() => buildPostBody({ text: 'hi' }, { accounts }))).toBe(ExitCode.USAGE);
  });

  it('refuses a platform that has no account, so no draft is saved without one', () => {
    const run = () => buildPostBody({ text: 'hi', platforms: ['INSTAGRAM', 'TWITTER'], accounts: ['tw_4d1b'] }, { accounts });

    expect(exitCodeOf(run)).toBe(ExitCode.USAGE);
    expect(run).toThrow(/INSTAGRAM/);
  });

  it('lets an update name a platform without an account, so it can keep the current targets', () => {
    const body = buildPostBody({ platforms: ['LINKEDIN'] }, { accounts, requireTargets: false, requireContent: false });

    expect(body.platforms).toEqual(['LINKEDIN']);
  });
});

describe('buildPostBody recurrence', () => {
  const scheduled = {
    text: 'hi',
    accounts: ['tw_4d1b'],
    at: '2026-10-05T09:00:00.000Z',
    timezone: 'Europe/Berlin',
  };

  it('sends the recurrence with only the fields that were set', () => {
    const body = buildPostBody(
      { ...scheduled, recurrence: { frequency: 'WEEKLY', weekdays: ['MONDAY', 'THURSDAY', 'MONDAY'], endsOn: '2026-12-31' } },
      { accounts }
    );

    expect(body.recurrence).toEqual({
      frequency: 'WEEKLY',
      weekdays: ['MONDAY', 'THURSDAY'],
      endsOn: '2026-12-31',
    });
    expect(body.scheduledAt).toBe('2026-10-05T09:00:00.000Z');
  });

  it('leaves recurrence out when none was asked for', () => {
    expect(buildPostBody(scheduled, { accounts })).not.toHaveProperty('recurrence');
  });

  it('refuses repeat fields without a frequency', () => {
    expect(exitCodeOf(() => buildPostBody({ ...scheduled, recurrence: { interval: 2 } }, { accounts }))).toBe(ExitCode.USAGE);
  });

  it('refuses a recurrence without a first date', () => {
    expect(exitCodeOf(() => buildPostBody({ ...scheduled, at: undefined, recurrence: { frequency: 'DAILY' } }, { accounts }))).toBe(ExitCode.USAGE);
  });

  it('refuses the combinations the API rejects', () => {
    const cases = [
      { ...scheduled, draft: true, recurrence: { frequency: 'DAILY' as const } },
      { ...scheduled, recurrence: { frequency: 'DAILY' as const, endsOn: '2026-12-31', maxOccurrences: 5 } },
      { ...scheduled, recurrence: { frequency: 'DAILY' as const, weekdays: ['MONDAY' as const] } },
      { ...scheduled, recurrence: { frequency: 'DAILY' as const, endsOn: '2026-10-04' } },
      {
        ...scheduled,
        accounts: ['tt_77aa'],
        platformConfigs: { TIKTOK: { privacyLevel: 'SELF_ONLY' } },
        recurrence: { frequency: 'DAILY' as const },
      },
    ];

    for (const input of cases) {
      expect(exitCodeOf(() => buildPostBody(input, { accounts }))).toBe(ExitCode.VALIDATION);
    }
  });

  it("allows an end date on the day of the first post in the post's timezone", () => {
    const body = buildPostBody(
      { ...scheduled, at: '2026-10-04T23:30:00.000Z', recurrence: { frequency: 'DAILY', endsOn: '2026-10-05' } },
      { accounts }
    );

    expect(body.recurrence?.endsOn).toBe('2026-10-05');
  });
});

describe('buildTargets', () => {
  it('returns the platforms and the routed target fields', () => {
    const { platforms, targets } = buildTargets({ platforms: ['TWITTER'], accounts: ['tw_4d1b', 'fb_page_91c'] }, accounts);

    expect(platforms).toEqual(['TWITTER', 'FACEBOOK']);
    expect(targets).toEqual({
      twitterConnectionIds: ['tw_4d1b'],
      pageIds: ['fb_page_91c'],
    });
  });
});

describe('sniffMimeType', () => {
  const head = (bytes: number[]): Buffer => Buffer.concat([Buffer.from(bytes), Buffer.alloc(12)]).subarray(0, 12);

  it('reads the signature rather than the extension', () => {
    expect(sniffMimeType(head([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMimeType(head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffMimeType(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]))).toBe('image/webp');
    expect(sniffMimeType(Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypisom')]))).toBe('video/mp4');
    expect(sniffMimeType(Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  ')]))).toBe('video/quicktime');
    expect(sniffMimeType(head([0x25, 0x50, 0x44, 0x46]))).toBeUndefined();
  });
});

describe('inferContentType', () => {
  it('maps the media count and kind onto a content type', () => {
    expect(inferContentType(0, [])).toBe('TEXT');
    expect(inferContentType(1, ['image/png'])).toBe('IMAGE');
    expect(inferContentType(1, ['video/mp4'])).toBe('VIDEO');
    expect(inferContentType(3, ['image/png'])).toBe('CAROUSEL');
    expect(inferContentType(1, ['application/pdf'])).toBe('DOCUMENT');
    expect(inferContentType(1, ['application/vnd.openxmlformats-officedocument.presentationml.presentation'])).toBe('DOCUMENT');
  });
});

describe('inspectLocalMedia', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adaptlypost-cli-media-'));
  const file = (name: string, bytes: Buffer): string => {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return path;
  };
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]);

  it('sniffs a PDF and gives an extensionless one a .pdf upload name', async () => {
    const media = await inspectLocalMedia(file('report', Buffer.from('%PDF-1.7\n%...')));

    expect(media.mimeType).toBe('application/pdf');
    expect(media.fileName).toBe('report.pdf');
  });

  it('types a ZIP by its .docx extension', async () => {
    const media = await inspectLocalMedia(file('notes.docx', zip));

    expect(media.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(media.fileName).toBe('notes.docx');
  });

  it('refuses a ZIP whose name does not say DOCX or PPTX', async () => {
    await expect(inspectLocalMedia(file('bundle.zip', zip))).rejects.toMatchObject({
      exitCode: ExitCode.VALIDATION,
    });
  });
});

describe('assertConfigKeys', () => {
  it('accepts every key the API reads', () => {
    for (const [platform, keys] of Object.entries(CONFIG_KEYS)) {
      const config = Object.fromEntries((keys ?? []).map((key) => [key, 'x']));
      expect(() => assertConfigKeys(platform as never, config)).not.toThrow();
    }
  });

  it('refuses a key the API would drop and suggests the real one', () => {
    const attempt = (platform: string, key: string): unknown => {
      try {
        assertConfigKeys(platform as never, { [key]: 'x' });
      } catch (error) {
        return error;
      }
      return undefined;
    };

    expect(attempt('YOUTUBE', 'title')).toMatchObject({
      exitCode: ExitCode.VALIDATION,
      message: 'Unknown YOUTUBE config key "title". Did you mean "videoTitle"?',
    });
    expect(attempt('TIKTOK', 'privacy_level')).toMatchObject({ message: expect.stringContaining('"privacyLevel"') });
    expect(attempt('PINTEREST', 'board')).toMatchObject({ message: expect.stringContaining('"boardId"') });
    expect(attempt('LINKEDIN', 'zzz')).toMatchObject({ message: 'Unknown LINKEDIN config key "zzz".' });
  });

  it('refuses the id field, which the CLI fills in from the account', () => {
    expect(() => assertConfigKeys('FACEBOOK', { pageId: 'p' })).toThrow(/filled in from the account/);
    expect(() => assertConfigKeys('INSTAGRAM', { connectionId: 'c' })).toThrow(/filled in from the account/);
  });
});

describe('per-platform options in frontmatter', () => {
  it('reads first comment images, a queue and the accounts posted by hand', () => {
    const input = parsePostInput(
      [
        '---',
        'queue: q_1',
        'queuePosition: first',
        'publishManually: [li_22aa]',
        'threads:',
        '  firstComment: Screenshots below',
        '  firstCommentMedia: [./one.png, https://cdn/two.png]',
        'linkedin:',
        '  firstComment: Deck below',
        '  firstCommentImages: ./deck.png',
        '---',
        'Hello',
      ].join('\n')
    );

    expect(input.queueId).toBe('q_1');
    expect(input.queuePosition).toBe('FIRST');
    expect(input.publishManually).toEqual(['li_22aa']);
    expect(input.firstCommentMedia).toEqual({
      THREADS: ['./one.png', 'https://cdn/two.png'],
      LINKEDIN: ['./deck.png'],
    });
    expect(input.platformConfigs).toBeUndefined();
  });

  it('pulls first comments, thumbnails, aspect ratios and keepLinks out of platform blocks', () => {
    const input = parsePostInput(
      [
        '---',
        'twitter:',
        '  firstComment: Link in the reply',
        '  firstCommentDelay: 20',
        '  keepLinks: true',
        'instagram:',
        '  postType: FEED',
        '  aspectRatio: portrait',
        '  fit: PAD',
        '  thumbnailMs: 1500',
        '  collaborators: [ada, "@grace"]',
        '  userTags:',
        '    - username: "@ada"',
        '      x: 0.5',
        '      y: 0.25',
        '    - grace',
        '  audio:',
        '    audioId: "901"',
        '    audioVolume: 40',
        'youtube:',
        '  thumbnail: https://cdn/yt.png',
        'google_business:',
        '  topicType: EVENT',
        '---',
        'Hello',
      ].join('\n')
    );

    expect(input.firstComments).toEqual({ TWITTER: 'Link in the reply' });
    expect(input.firstCommentDelays).toEqual({ TWITTER: 20 });
    expect(input.twitterKeepLinks).toBe(true);
    expect(input.platformAspectRatios).toEqual({ INSTAGRAM: { aspectRatio: 'PORTRAIT', fit: 'PAD' } });
    expect(input.platformThumbnails).toEqual({
      INSTAGRAM: { thumbnailTimestampMs: 1500 },
      YOUTUBE: { thumbnailUrl: 'https://cdn/yt.png' },
    });
    expect(input.platformConfigs).toEqual({
      INSTAGRAM: {
        postType: 'FEED',
        collaborators: ['ada', '@grace'],
        userTags: [{ username: '@ada', x: 0.5, y: 0.25 }, 'grace'],
        audio: { audioId: '901', audioVolume: 40 },
      },
      GOOGLE_BUSINESS: { topicType: 'EVENT' },
    });
  });

  it('keeps Facebook carousel cards from a facebook block as config keys', () => {
    const input = parsePostInput(
      [
        '---',
        'facebook:',
        '  imageLayout: CAROUSEL',
        '  carouselCards:',
        '    - link: https://acme.test/a',
        '      title: Shoes',
        '    - link: https://acme.test/b',
        '---',
        'Hi',
      ].join('\n')
    );

    expect(input.platformConfigs).toEqual({
      FACEBOOK: {
        imageLayout: 'CAROUSEL',
        carouselCards: [{ link: 'https://acme.test/a', title: 'Shoes' }, { link: 'https://acme.test/b' }],
      },
    });
    expect(() => assertConfigKeys('FACEBOOK', input.platformConfigs?.FACEBOOK ?? {})).not.toThrow();
  });

  it('reads a top-level twitterKeepLinks key and refuses keepLinks outside the X block', () => {
    expect(parsePostInput('---\ntwitterKeepLinks: false\n---\nHi').twitterKeepLinks).toBe(false);
    expect(exitCodeOf(() => parsePostInput('---\nlinkedin:\n  keepLinks: true\n---\nHi'))).toBe(ExitCode.VALIDATION);
  });

  it('refuses an aspect ratio the API does not know', () => {
    expect(exitCodeOf(() => parsePostInput('---\ninstagram:\n  aspectRatio: WIDE\n---\nHi'))).toBe(ExitCode.VALIDATION);
  });

  it('merges per-platform options field by field', () => {
    const merged = mergePostInput(
      {
        firstComments: { TWITTER: 'a' },
        firstCommentDelays: { TWITTER: 5 },
        platformAspectRatios: { INSTAGRAM: { aspectRatio: 'SQUARE' } },
      },
      {
        firstComments: { LINKEDIN: 'b' },
        firstCommentDelays: { LINKEDIN: 60 },
        platformAspectRatios: { INSTAGRAM: { fit: 'PAD' } },
      }
    );
    expect(merged.firstComments).toEqual({ TWITTER: 'a', LINKEDIN: 'b' });
    expect(merged.firstCommentDelays).toEqual({ TWITTER: 5, LINKEDIN: 60 });
    expect(merged.platformAspectRatios).toEqual({ INSTAGRAM: { aspectRatio: 'SQUARE', fit: 'PAD' } });
  });

  it("reads a platform's own media and alt texts, one alt text per list item, commas kept", () => {
    const input = parsePostInput(
      [
        '---',
        'media: [./long.mp4]',
        'tiktok:',
        '  media: [./short.mp4]',
        '  alt:',
        '    - "A 30 second cut, with captions"',
        'twitter:',
        '  mediaUrls:',
        '    - https://cdn/a.png',
        '    - https://cdn/b.png',
        '  alt: One alt text, not two',
        '---',
        'Hi',
      ].join('\n')
    );

    expect(input.platformMedia).toEqual({
      TIKTOK: { media: ['./short.mp4'], alt: ['A 30 second cut, with captions'] },
      TWITTER: { media: ['https://cdn/a.png', 'https://cdn/b.png'], alt: ['One alt text, not two'] },
    });
    expect(input.platformConfigs).toBeUndefined();
  });

  it("lets a flag's platform media replace the file's and keeps the file's alt text", () => {
    const merged = mergePostInput(
      { platformMedia: { TIKTOK: { media: ['./a.mp4'], alt: ['Cut'] }, TWITTER: { media: ['./x.png'] } } },
      { platformMedia: { TIKTOK: { media: ['./b.mp4'] } } }
    );
    expect(merged.platformMedia).toEqual({
      TIKTOK: { media: ['./b.mp4'], alt: ['Cut'] },
      TWITTER: { media: ['./x.png'] },
    });
  });
});

describe('thread replies in frontmatter', () => {
  it("reads a platform's thread as a YAML list of texts and text-and-media blocks", () => {
    const input = parsePostInput(
      [
        '---',
        'twitter:',
        '  thread:',
        '    - Second post, with a comma',
        '    - text: Third post with a chart',
        '      media: [./chart.png, https://cdn/b.png]',
        '    - media:',
        '        - https://cdn/c.gif',
        '    - Note: a colon stays text',
        '    - |',
        '      Two lines',
        '      of text',
        'bluesky:',
        '  threadReplies: [Only one]',
        '---',
        'Opening post',
      ].join('\n')
    );

    expect(input.text).toBe('Opening post');
    expect(input.threadReplies).toEqual({
      TWITTER: [
        { text: 'Second post, with a comma', media: [] },
        { text: 'Third post with a chart', media: ['./chart.png', 'https://cdn/b.png'] },
        { text: '', media: ['https://cdn/c.gif'] },
        { text: 'Note: a colon stays text', media: [] },
        { text: 'Two lines\nof text\n', media: [] },
      ],
      BLUESKY: [{ text: 'Only one', media: [] }],
    });
    expect(input.platformConfigs).toBeUndefined();
  });

  it('reads an empty list as a thread to remove', () => {
    expect(parsePostInput('---\nthreads:\n  thread: []\n---\nHi').threadReplies).toEqual({ THREADS: [] });
  });

  it('refuses a thread that is not a list, an empty item and an unknown reply key', () => {
    expect(exitCodeOf(() => parsePostInput('---\nx:\n  thread: Just one\n---\nHi'))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => parsePostInput('---\nx:\n  thread:\n    - \n---\nHi'))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => parsePostInput('---\nx:\n  thread:\n    - text: Hi\n      link: https://a\n---\nHi'))).toBe(ExitCode.VALIDATION);
  });

  it("lets the flags replace a platform's thread from the file and keeps the others", () => {
    const merged = mergePostInput(
      { threadReplies: { TWITTER: [{ text: 'file', media: [] }], BLUESKY: [{ text: 'file', media: [] }] } },
      { threadReplies: { TWITTER: [{ text: 'flag', media: [] }] } }
    );
    expect(merged.threadReplies).toEqual({
      TWITTER: [{ text: 'flag', media: [] }],
      BLUESKY: [{ text: 'file', media: [] }],
    });
  });
});

describe('buildPlatformExtras threads', () => {
  it('trims the replies and sends mediaUrls parallel to the texts only when a reply has images', () => {
    expect(
      buildPlatformExtras({
        threadReplies: {
          TWITTER: [
            { text: '  Second  ', media: [] },
            { text: '', media: ['https://cdn/a.png', './b.webp'] },
          ],
          MASTODON: [{ text: 'Only text', media: [] }],
        },
      })
    ).toEqual({
      threadReplies: [
        { platform: 'TWITTER', texts: ['Second', ''], mediaUrls: [[], ['https://cdn/a.png', './b.webp']] },
        { platform: 'MASTODON', texts: ['Only text'] },
      ],
    });
  });

  it('does not hold X and Mastodon replies to 280 and 500 characters, which accounts can raise', () => {
    const long = [{ text: 'x'.repeat(600), media: [] }];
    expect(buildPlatformExtras({ threadReplies: { TWITTER: long, MASTODON: long } }).threadReplies).toHaveLength(2);
  });

  it('counts an emoji as one character on Bluesky', () => {
    const replies = [{ text: '👩‍👩‍👧'.repeat(300), media: [] }];
    expect(buildPlatformExtras({ threadReplies: { BLUESKY: replies } }).threadReplies).toHaveLength(1);
  });

  it('refuses what the API would reject', () => {
    const reply = (text: string, media: string[] = []) => ({ text, media });
    const cases = [
      { threadReplies: { LINKEDIN: [reply('hi')] } },
      { threadReplies: { TWITTER: [reply('  ')] } },
      { threadReplies: { BLUESKY: [reply('x'.repeat(301))] } },
      { threadReplies: { THREADS: [reply('x'.repeat(501))] } },
      { threadReplies: { TWITTER: Array.from({ length: 26 }, () => reply('hi')) } },
      { threadReplies: { TWITTER: [reply('hi', ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'])] } },
      { threadReplies: { TWITTER: [reply('hi', ['https://cdn/clip.mp4'])] } },
      { threadReplies: { TWITTER: [reply('hi')] }, firstComments: { TWITTER: 'hi' } },
    ];
    for (const input of cases) {
      expect(exitCodeOf(() => buildPlatformExtras(input))).toBe(ExitCode.VALIDATION);
    }
  });

  it('refuses a thread for a platform the post does not go to', () => {
    expect(
      exitCodeOf(() => buildPostBody({ text: 'Hi', accounts: ['tw_4d1b'], threadReplies: { BLUESKY: [{ text: 'More', media: [] }] } }, { accounts }))
    ).toBe(ExitCode.VALIDATION);
  });
});

describe('buildPlatformExtras', () => {
  it('builds the three arrays, trimming comments and dropping a frame an image-only platform cannot use', () => {
    expect(
      buildPlatformExtras({
        firstComments: { LINKEDIN: '  More in the comments  ' },
        platformThumbnails: {
          TIKTOK: { thumbnailTimestampMs: 0 },
          INSTAGRAM: { thumbnailUrl: 'https://cdn/ig.png', thumbnailTimestampMs: 900 },
        },
        platformAspectRatios: { TIKTOK: { aspectRatio: 'VERTICAL' } },
      })
    ).toEqual({
      firstComments: [{ platform: 'LINKEDIN', text: 'More in the comments' }],
      platformThumbnails: [
        { platform: 'TIKTOK', thumbnailTimestampMs: 0 },
        { platform: 'INSTAGRAM', thumbnailUrl: 'https://cdn/ig.png', thumbnailTimestampMs: 900 },
      ],
      platformAspectRatios: [{ platform: 'TIKTOK', aspectRatio: 'VERTICAL' }],
    });
  });

  it('puts each first comment delay on the comment of its platform, up to 10080 minutes', () => {
    expect(
      buildPlatformExtras({
        firstComments: { LINKEDIN: 'Later', TWITTER: 'Now' },
        firstCommentDelays: { LINKEDIN: 10080 },
      })
    ).toEqual({
      firstComments: [
        { platform: 'LINKEDIN', text: 'Later', delayMinutes: 10080 },
        { platform: 'TWITTER', text: 'Now' },
      ],
    });
  });

  it('takes a Threads first comment of up to 500 characters', () => {
    expect(buildPlatformExtras({ firstComments: { THREADS: 'x'.repeat(500) } })).toEqual({
      firstComments: [{ platform: 'THREADS', text: 'x'.repeat(500) }],
    });
  });

  it('refuses what the API would reject', () => {
    const cases = [
      { firstComments: { TIKTOK: 'hi' } },
      { firstComments: { INSTAGRAM: 'x'.repeat(2201) } },
      { firstComments: { TWITTER: '   ' } },
      { firstComments: { THREADS: 'x'.repeat(501) } },
      { firstComments: { TWITTER: 'x'.repeat(281) } },
      { firstCommentDelays: { TWITTER: 30 } },
      { firstComments: { TWITTER: 'hi' }, firstCommentDelays: { TWITTER: 10081 } },
      { firstComments: { TWITTER: 'hi' }, firstCommentDelays: { TWITTER: -1 } },
      { firstComments: { TWITTER: 'hi' }, firstCommentDelays: { TWITTER: 2.5 } },
      { platformThumbnails: { THREADS: { thumbnailUrl: 'https://cdn/a.png' } } },
      { platformThumbnails: { TIKTOK: { thumbnailUrl: 'https://cdn/a.png' } } },
      { platformAspectRatios: { FACEBOOK: { aspectRatio: 'SQUARE' as const } } },
      { platformAspectRatios: { INSTAGRAM: { aspectRatio: 'VERTICAL' as const } } },
      { platformAspectRatios: { INSTAGRAM: { fit: 'PAD' as const } } },
    ];
    for (const input of cases) {
      expect(exitCodeOf(() => buildPlatformExtras(input))).toBe(ExitCode.VALIDATION);
    }
  });
});

describe('normalizeConfig', () => {
  it('defaults a Google Business config to STANDARD and normalizes enum spellings', () => {
    expect(normalizeConfig('GOOGLE_BUSINESS', { callToActionType: 'learn more', callToActionUrl: 'https://acme.test' })).toEqual({
      topicType: 'STANDARD',
      callToActionType: 'LEARN_MORE',
      callToActionUrl: 'https://acme.test',
    });
    expect(normalizeConfig('GOOGLE_BUSINESS', { callToActionType: 'call' })).toEqual({
      topicType: 'STANDARD',
      callToActionType: 'CALL',
    });
  });

  it('refuses an incomplete event, a button without a link and a malformed date', () => {
    const configs: FrontmatterMap[] = [
      { topicType: 'EVENT', eventTitle: 'Open day' },
      { topicType: 'STANDARD', callToActionType: 'BOOK' },
      { topicType: 'OFFER', eventTitle: 'Sale', eventStart: '2026-10-01 18:00', eventEnd: '2026-10-02' },
      { topicType: 'PARTY' },
    ];
    for (const config of configs) {
      expect(exitCodeOf(() => normalizeConfig('GOOGLE_BUSINESS', config))).toBe(ExitCode.VALIDATION);
    }
  });

  it('strips @ from Instagram collaborators, drops duplicates and caps them at 3', () => {
    expect(normalizeConfig('INSTAGRAM', { collaborators: ['@ada', 'ADA', 'grace'] })).toEqual({
      collaborators: ['ada', 'grace'],
    });
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { collaborators: ['a', 'b', 'c', 'd'] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { collaborators: ['no spaces'] }))).toBe(ExitCode.VALIDATION);
  });

  it('reads Instagram user tags from blocks or bare usernames, drops duplicates and caps them at 20', () => {
    expect(
      normalizeConfig('INSTAGRAM', {
        userTags: [{ username: '@ada', x: 0.5, y: '0.25' }, 'ADA', 'grace', { username: 'linus', x: 0, y: 1 }],
      })
    ).toEqual({
      userTags: [{ username: 'ada', x: 0.5, y: 0.25 }, { username: 'grace' }, { username: 'linus', x: 0, y: 1 }],
    });
    expect(normalizeConfig('INSTAGRAM', { userTags: '@ada' })).toEqual({ userTags: [{ username: 'ada' }] });

    const tooMany = Array.from({ length: 21 }, (_, index) => `user${index}`);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { userTags: tooMany }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { userTags: ['no spaces'] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { userTags: [{ username: 'ada', x: 1.5, y: 0 }] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { userTags: [{ username: 'ada', x: 0.5 }] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { userTags: [{ username: 'ada', left: 0.5 }] }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the Instagram AI label as a boolean', () => {
    expect(normalizeConfig('INSTAGRAM', { aiGenerated: true })).toEqual({ aiGenerated: true });
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { aiGenerated: 'maybe' }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the Facebook AI label as a boolean', () => {
    expect(normalizeConfig('FACEBOOK', { aiGenerated: true })).toEqual({ aiGenerated: true });
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { aiGenerated: 'maybe' }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the X, Threads and Pinterest AI labels as booleans', () => {
    for (const platform of ['TWITTER', 'THREADS', 'PINTEREST'] as const) {
      expect(normalizeConfig(platform, { aiGenerated: true })).toEqual({ aiGenerated: true });
      expect(exitCodeOf(() => normalizeConfig(platform, { aiGenerated: 'maybe' }))).toBe(ExitCode.VALIDATION);
    }
  });

  it('trims the Threads topicTag and drops a blank one', () => {
    expect(normalizeConfig('THREADS', { topicTag: '  Coffee  ' })).toEqual({ topicTag: 'Coffee' });
    expect(normalizeConfig('THREADS', { topicTag: '   ' })).toEqual({});
    expect(normalizeConfig('THREADS', { topicTag: 'x'.repeat(50) })).toEqual({ topicTag: 'x'.repeat(50) });
  });

  it.each(['Coffee.Tea', 'Coffee & Tea', 'x'.repeat(51)])('refuses the Threads topicTag %s', (topicTag) => {
    expect(exitCodeOf(() => normalizeConfig('THREADS', { topicTag }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the YouTube altered or synthetic content label as a boolean', () => {
    expect(normalizeConfig('YOUTUBE', { aiGenerated: true })).toEqual({ aiGenerated: true });
    expect(exitCodeOf(() => normalizeConfig('YOUTUBE', { aiGenerated: 'maybe' }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the YouTube scheduleOnYouTube choice as a boolean', () => {
    expect(normalizeConfig('YOUTUBE', { scheduleOnYouTube: true })).toEqual({ scheduleOnYouTube: true });
    expect(exitCodeOf(() => normalizeConfig('YOUTUBE', { scheduleOnYouTube: 'yes please' }))).toBe(ExitCode.VALIDATION);
  });

  it('checks Instagram audio keys and volumes', () => {
    expect(normalizeConfig('INSTAGRAM', { audio: '901' })).toEqual({ audio: { audioId: '901' } });
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { audio: { audioId: '901', volume: 50 } }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { audio: { audioId: '901', audioVolume: 0 } }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('INSTAGRAM', { audio: { title: 'No id' } }))).toBe(ExitCode.VALIDATION);
  });

  it('turns a numeric Facebook text background id into a string and refuses anything but digits', () => {
    expect(normalizeConfig('FACEBOOK', { textFormatPresetId: 106018623298955 })).toEqual({
      textFormatPresetId: '106018623298955',
    });
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { textFormatPresetId: 'purple' }))).toBe(ExitCode.VALIDATION);
  });

  it.each(['FACEBOOK', 'LINKEDIN'] as const)('trims a %s link card URL and refuses one that is not http or https', (platform) => {
    expect(normalizeConfig(platform, { link: ' https://acme.test/pricing ' })).toEqual({
      link: 'https://acme.test/pricing',
    });
    expect(normalizeConfig(platform, { link: ' ' })).toEqual({});
    expect(exitCodeOf(() => normalizeConfig(platform, { link: 'ftp://acme.test/pricing' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig(platform, { link: `https://acme.test/${'a'.repeat(2048)}` }))).toBe(ExitCode.VALIDATION);
  });

  it('reads a Facebook carousel layout and its cards, implying CAROUSEL from the cards', () => {
    expect(
      normalizeConfig('FACEBOOK', {
        carouselCards: [{ link: ' https://acme.test/a ', title: 'A', description: '' }, 'https://acme.test/b'],
      })
    ).toEqual({
      imageLayout: 'CAROUSEL',
      carouselCards: [{ link: 'https://acme.test/a', title: 'A' }, { link: 'https://acme.test/b' }],
    });
    expect(normalizeConfig('FACEBOOK', { imageLayout: 'grid' })).toEqual({ imageLayout: 'GRID' });
  });

  it('refuses a Facebook layout it does not know, cards on a grid, more than 5 cards, or a card without a link', () => {
    const card = { link: 'https://acme.test' };
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { imageLayout: 'STACK' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { imageLayout: 'GRID', carouselCards: [card] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { carouselCards: Array(6).fill(card) }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { carouselCards: [{ title: 'No link' }] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('FACEBOOK', { carouselCards: [{ url: 'https://acme.test' }] }))).toBe(ExitCode.VALIDATION);
  });

  it('turns a numeric Pinterest board id into a string and refuses one too long to be a number', () => {
    expect(normalizeConfig('PINTEREST', { boardId: 549755885175, title: 'Recipes' })).toEqual({
      boardId: '549755885175',
      title: 'Recipes',
    });
    expect(normalizeConfig('PINTEREST', { boardId: ' ', link: 'https://acme.test' })).toEqual({
      link: 'https://acme.test',
    });
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { boardId: 1125899906842624000 }))).toBe(ExitCode.VALIDATION);
  });

  it('trims a Pinterest board name and refuses it empty, too long, or next to a board id', () => {
    expect(normalizeConfig('PINTEREST', { boardName: ' Recipes ', title: 'Soup' })).toEqual({
      boardName: 'Recipes',
      title: 'Soup',
    });
    expect(normalizeConfig('PINTEREST', { boardId: ' ', boardName: 'Recipes' })).toEqual({ boardName: 'Recipes' });
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { boardName: '  ' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { boardName: 'x'.repeat(181) }))).toBe(ExitCode.VALIDATION);
    expect(() => normalizeConfig('PINTEREST', { boardId: '549755885175', boardName: 'Recipes' })).toThrow(
      'Pass boardId or boardName for a Pinterest account, not both.'
    );
  });

  it('trims a Pinterest board section and refuses its name empty, too long, or next to a section id', () => {
    expect(normalizeConfig('PINTEREST', { boardId: 'b1', boardSectionName: ' Spring ', aiGeneratedPerson: true })).toEqual({
      boardId: 'b1',
      boardSectionName: 'Spring',
      aiGeneratedPerson: true,
    });
    expect(normalizeConfig('PINTEREST', { boardId: 'b1', boardSectionId: ' s1 ' })).toEqual({
      boardId: 'b1',
      boardSectionId: 's1',
    });
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { boardSectionName: '  ' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { boardSectionName: 'x'.repeat(181) }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('PINTEREST', { aiGeneratedPerson: 'maybe' }))).toBe(ExitCode.VALIDATION);
    expect(() => normalizeConfig('PINTEREST', { boardSectionId: 's1', boardSectionName: 'Spring' })).toThrow(
      'Pass boardSectionId or boardSectionName for a Pinterest account, not both.'
    );
  });
});

describe('normalizeConfig for TUMBLR', () => {
  it('strips leading #, trims, drops empty and repeated tags ignoring case', () => {
    expect(normalizeConfig('TUMBLR', { tags: ['##art', ' Art ', '#', 'prints'], title: '  Notes  ', sourceUrl: ' ' })).toEqual({
      tags: ['art', 'prints'],
      title: 'Notes',
    });
    expect(normalizeConfig('TUMBLR', { tags: 'solo' })).toEqual({ tags: ['solo'] });
  });

  it('refuses a comma, an unquoted # in YAML, too many tags and text over the limits', () => {
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { tags: ['art, prints'] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { tags: 'art,prints' }))).toBe(ExitCode.VALIDATION);
    expect(() => normalizeConfig('TUMBLR', { tags: [null] })).toThrow(/tag 1 is empty/);
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { tags: Array.from({ length: 31 }, (_value, index) => `t${index}`) }))).toBe(
      ExitCode.VALIDATION
    );
    expect(normalizeConfig('TUMBLR', { tags: [...Array.from({ length: 30 }, (_value, index) => `t${index}`), 'T0'] }).tags).toHaveLength(30);
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { tags: ['x'.repeat(141)] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { title: 'x'.repeat(4097) }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('TUMBLR', { sourceUrl: `https://a.example/${'x'.repeat(2048)}` }))).toBe(ExitCode.VALIDATION);
  });

  it('refuses a Tumblr config key the API does not read', () => {
    expect(() => assertConfigKeys('TUMBLR', { tag: ['art'] })).toThrow(/Did you mean "tags"/);
  });
});

describe('normalizeConfig for SNAPCHAT', () => {
  it('reads the post type and story duration in any case and refuses values Snapchat does not take', () => {
    expect(normalizeConfig('SNAPCHAT', { postType: 'spotlight', storyDuration: 'three days' })).toEqual({
      postType: 'SPOTLIGHT',
      storyDuration: 'THREE_DAYS',
    });
    expect(normalizeConfig('SNAPCHAT', {})).toEqual({});
    expect(exitCodeOf(() => normalizeConfig('SNAPCHAT', { postType: 'REEL' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('SNAPCHAT', { storyDuration: 'ONE_MONTH' }))).toBe(ExitCode.VALIDATION);
  });

  it('refuses a Snapchat config key the API does not read', () => {
    expect(() => assertConfigKeys('SNAPCHAT', { duration: 'ONE_DAY' })).toThrow(/Did you mean "storyDuration"/);
  });
});

describe('normalizeConfig for WORDPRESS', () => {
  it('trims text, keeps category ids as numbers and drops empty and repeated tags ignoring case', () => {
    expect(
      normalizeConfig('WORDPRESS', {
        title: '  Launch notes  ',
        excerpt: ' ',
        categoryIds: [12, '3', 12],
        tags: ['Release', ' release ', '', 'Q4, 2026'],
      })
    ).toEqual({ title: 'Launch notes', categoryIds: [12, 3], tags: ['Release', 'Q4, 2026'] });
    expect(normalizeConfig('WORDPRESS', { categoryIds: 7, tags: 'solo' })).toEqual({ categoryIds: [7], tags: ['solo'] });
  });

  it('refuses a category id that is not a whole number from 1 and text over the limits', () => {
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { categoryIds: [0] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { categoryIds: ['News'] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { categoryIds: [1.5] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { categoryIds: Array.from({ length: 51 }, (_value, index) => index + 1) }))).toBe(
      ExitCode.VALIDATION
    );
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { tags: Array.from({ length: 51 }, (_value, index) => `t${index}`) }))).toBe(
      ExitCode.VALIDATION
    );
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { tags: ['x'.repeat(101)] }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { title: 'x'.repeat(301) }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { excerpt: 'x'.repeat(1001) }))).toBe(ExitCode.VALIDATION);
  });

  it('reads the status in any case and refuses one WordPress does not take', () => {
    expect(normalizeConfig('WORDPRESS', { status: 'draft' })).toEqual({ status: 'DRAFT' });
    expect(normalizeConfig('WORDPRESS', { status: 'Pending' })).toEqual({ status: 'PENDING' });
    expect(exitCodeOf(() => normalizeConfig('WORDPRESS', { status: 'private' }))).toBe(ExitCode.VALIDATION);
    expect(() => assertConfigKeys('WORDPRESS', { status: 'DRAFT' })).not.toThrow();
  });

  it('refuses a WordPress config key the API does not read', () => {
    expect(() => assertConfigKeys('WORDPRESS', { categories: [1] })).toThrow(/Did you mean "categoryIds"/);
  });
});

describe('normalizeConfig for the YouTube audio language', () => {
  it('keeps a language tag and null, and refuses anything else', () => {
    expect(normalizeConfig('YOUTUBE', { defaultAudioLanguage: ' pt-BR ' })).toEqual({ defaultAudioLanguage: 'pt-BR' });
    expect(normalizeConfig('YOUTUBE', { defaultAudioLanguage: 'es-419' })).toEqual({ defaultAudioLanguage: 'es-419' });
    expect(normalizeConfig('YOUTUBE', { defaultAudioLanguage: null })).toEqual({ defaultAudioLanguage: null });
    expect(exitCodeOf(() => normalizeConfig('YOUTUBE', { defaultAudioLanguage: 'Portuguese' }))).toBe(ExitCode.VALIDATION);
    expect(exitCodeOf(() => normalizeConfig('YOUTUBE', { defaultAudioLanguage: `en-${'a'.repeat(40)}` }))).toBe(ExitCode.VALIDATION);
  });
});

describe('normalizeConfig for a YouTube caption', () => {
  const captionUrl = 'https://cdn.example.com/captions.srt';

  it('keeps a caption with its language, and null to clear it', () => {
    expect(normalizeConfig('YOUTUBE', { captionUrl, captionLanguage: ' pt-BR ' })).toEqual({ captionUrl, captionLanguage: 'pt-BR' });
    expect(normalizeConfig('YOUTUBE', { captionUrl: null })).toEqual({ captionUrl: null });
    expect(normalizeConfig('YOUTUBE', { videoTitle: 'Launch' })).toEqual({ videoTitle: 'Launch' });
  });

  it.each<FrontmatterMap>([
    { captionUrl },
    { captionLanguage: 'en' },
    { captionUrl: null, captionLanguage: 'en' },
    { captionUrl, captionLanguage: 'English' },
  ])('refuses %j', (config) => {
    expect(exitCodeOf(() => normalizeConfig('YOUTUBE', config))).toBe(ExitCode.VALIDATION);
  });
});

describe('pickPinterestBoard', () => {
  const board = (id: string, name: string): PinterestBoard => ({ id, name });
  const boards = [
    board('b1', 'Small Living Room Ideas'),
    board('b2', 'small living room ideas'),
    board('b3', 'Kitchen'),
    board('b4', ' Garden '),
    board('b5', 'Patio'),
    board('b6', 'PATIO'),
  ];

  it('takes the one exact match, even when another board matches ignoring case', () => {
    expect(pickPinterestBoard(boards, 'Small Living Room Ideas', 'pin_1').id).toBe('b1');
    expect(pickPinterestBoard(boards, 'small living room ideas', 'pin_1').id).toBe('b2');
  });

  it('trims both names and falls back to the one match ignoring case', () => {
    expect(pickPinterestBoard(boards, '  Garden', 'pin_1').id).toBe('b4');
    expect(pickPinterestBoard(boards, 'KITCHEN', 'pin_1').id).toBe('b3');
  });

  it('refuses a name no board has, pointing at the board list', () => {
    let thrown: unknown;
    try {
      pickPinterestBoard(boards, 'Bathroom', 'pin_1');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      exitCode: ExitCode.VALIDATION,
      message: 'No board named "Bathroom" on this Pinterest account.',
      hint: 'List its boards with: adaptlypost accounts pinterest-boards pin_1',
    });
  });

  it('refuses a name several boards share, listing their ids', () => {
    expect(() => pickPinterestBoard(boards, 'patio', 'pin_1')).toThrow(
      '2 boards on this Pinterest account are named "patio". Pass boardId instead, one of: b5, b6'
    );
    expect(exitCodeOf(() => pickPinterestBoard([board('a', 'Same'), board('b', 'Same')], 'Same', 'pin_1'))).toBe(ExitCode.VALIDATION);
  });
});

describe('buildPostBody with the new platforms and options', () => {
  it('routes a Google Business Profile location and fills in its config', () => {
    const body = buildPostBody(
      {
        text: 'Open day on Saturday',
        accounts: ['gbp_1'],
        platformConfigs: {
          GOOGLE_BUSINESS: {
            topicType: 'event',
            eventTitle: 'Open day',
            eventStart: '2026-10-17T10:00',
            eventEnd: '2026-10-17T16:00',
          },
        },
      },
      { accounts: moreAccounts }
    );

    expect(body.platforms).toEqual(['GOOGLE_BUSINESS']);
    expect(body.googleBusinessConnectionIds).toEqual(['gbp_1']);
    expect(body.googleBusinessConfigs).toEqual([
      {
        connectionId: 'gbp_1',
        topicType: 'EVENT',
        eventTitle: 'Open day',
        eventStart: '2026-10-17T10:00',
        eventEnd: '2026-10-17T16:00',
      },
    ]);
  });

  it('routes a TELEGRAM account to telegramConnectionIds', () => {
    const body = buildPostBody({ text: 'Hi', accounts: ['tg_1'] }, { accounts: moreAccounts });

    expect(body.platforms).toEqual(['TELEGRAM']);
    expect(body.telegramConnectionIds).toEqual(['tg_1']);
  });

  it('routes a TUMBLR account to tumblrConnectionIds with the tumblr block of the frontmatter', () => {
    const input = parsePostInput(
      [
        '---',
        'accounts: [tb_1]',
        'tumblr:',
        '  title: Studio notes',
        '  sourceUrl: https://acme.example/prints',
        '  tags:',
        '    - "#art"',
        '    - ART',
        '    - risograph prints',
        '---',
        'New prints',
      ].join('\n')
    );
    const body = buildPostBody(input, { accounts: moreAccounts });

    expect(body.platforms).toEqual(['TUMBLR']);
    expect(body.tumblrConnectionIds).toEqual(['tb_1']);
    expect(body.tumblrConfigs).toEqual([
      {
        connectionId: 'tb_1',
        tags: ['art', 'risograph prints'],
        title: 'Studio notes',
        sourceUrl: 'https://acme.example/prints',
      },
    ]);
  });

  it('routes a WORDPRESS account to wordpressConnectionIds with the wordpress block of the frontmatter', () => {
    const input = parsePostInput(
      [
        '---',
        'accounts: [wp_1]',
        'wordpress:',
        '  title: Launch notes',
        '  excerpt: What shipped this week',
        '  categoryIds: [12, 3]',
        '  tags:',
        '    - release',
        '    - Release',
        '---',
        'We shipped it',
      ].join('\n')
    );
    const body = buildPostBody(input, { accounts: moreAccounts });

    expect(body.platforms).toEqual(['WORDPRESS']);
    expect(body.wordpressConnectionIds).toEqual(['wp_1']);
    expect(body.wordpressConfigs).toEqual([
      {
        connectionId: 'wp_1',
        title: 'Launch notes',
        excerpt: 'What shipped this week',
        categoryIds: [12, 3],
        tags: ['release'],
      },
    ]);
  });

  it('routes every SNAPCHAT account to snapchatConnectionIds with the snapchat block of the frontmatter', () => {
    const input = parsePostInput(
      [
        '---',
        'accounts: [sc_1, sc_2]',
        'media: https://cdn/teaser.mp4',
        'snapchat:',
        '  postType: STORY',
        '  storyDuration: ONE_WEEK',
        '---',
        'Drops Friday',
      ].join('\n')
    );
    const body = buildPostBody(input, { accounts: moreAccounts });

    expect(body.platforms).toEqual(['SNAPCHAT']);
    expect(body.snapchatConnectionIds).toEqual(['sc_1', 'sc_2']);
    expect(body.snapchatConfigs).toEqual([
      { connectionId: 'sc_1', postType: 'STORY', storyDuration: 'ONE_WEEK' },
      { connectionId: 'sc_2', postType: 'STORY', storyDuration: 'ONE_WEEK' },
    ]);
  });

  it('sends an image and a video as one carousel to every DISCORD channel, with the alt text and no config', () => {
    const input = parsePostInput(
      [
        '---',
        'accounts: [dc_1, dc_2]',
        'media: [https://cdn/glazes.jpg, https://cdn/kiln.mp4]',
        'alt: Six glazed bowls',
        'timezone: UTC',
        '---',
        '**New glazes**',
      ].join('\n')
    );

    expect(buildPostBody(input, { accounts: moreAccounts })).toEqual({
      text: '**New glazes**',
      contentType: 'CAROUSEL',
      timezone: 'UTC',
      platforms: ['DISCORD'],
      discordConnectionIds: ['dc_1', 'dc_2'],
      mediaUrls: ['https://cdn/glazes.jpg', 'https://cdn/kiln.mp4'],
      mediaAltTexts: ['Six glazed bowls'],
    });
  });

  it('sends a frame as the YouTube thumbnail', () => {
    expect(buildPlatformExtras({ platformThumbnails: { YOUTUBE: { thumbnailTimestampMs: 10 } } })).toEqual({
      platformThumbnails: [{ platform: 'YOUTUBE', thumbnailTimestampMs: 10 }],
    });
  });

  it('sends twitterKeepLinks and the extras, and refuses extras for a platform the post skips', () => {
    const body = buildPostBody(
      { text: 'See example.com', accounts: ['tw_4d1b'], twitterKeepLinks: true, firstComments: { TWITTER: 'More' } },
      { accounts }
    );
    expect(body.twitterKeepLinks).toBe(true);
    expect(body.firstComments).toEqual([{ platform: 'TWITTER', text: 'More' }]);

    expect(exitCodeOf(() => buildPostBody({ text: 'Hi', accounts: ['tw_4d1b'], firstComments: { LINKEDIN: 'More' } }, { accounts }))).toBe(
      ExitCode.VALIDATION
    );
  });

  it("sends a platform's own media with its alt texts and leaves out a platform with an empty list", () => {
    expect(
      buildPlatformExtras({
        platformMedia: {
          TIKTOK: { media: [' https://cdn/short.mp4 '], alt: ['Short cut'] },
          TWITTER: { media: ['https://cdn/a.png', 'https://cdn/b.png'] },
          LINKEDIN: { media: [] },
        },
      })
    ).toEqual({
      platformMedia: [
        { platform: 'TIKTOK', mediaUrls: ['https://cdn/short.mp4'], mediaAltTexts: ['Short cut'] },
        { platform: 'TWITTER', mediaUrls: ['https://cdn/a.png', 'https://cdn/b.png'] },
      ],
    });
  });

  it('refuses platform media the API would reject', () => {
    const cases = [
      { platformMedia: { TIKTOK: { alt: ['No media'] } } },
      { platformMedia: { TIKTOK: { media: ['data:video/mp4;base64,AAAA'] } } },
      { platformMedia: { TIKTOK: { media: ['https://cdn/a.mp4'], alt: ['One', 'Two'] } } },
      { platformMedia: { TIKTOK: { media: ['https://cdn/a.mp4'], alt: ['x'.repeat(1001)] } } },
    ];
    for (const input of cases) {
      expect(exitCodeOf(() => buildPlatformExtras(input))).toBe(ExitCode.VALIDATION);
    }
    expect(buildPlatformExtras({ platformMedia: { TIKTOK: { media: ['https://cdn/a.mp4'], alt: ['x'.repeat(1000)] } } }).platformMedia).toHaveLength(
      1
    );
  });

  it("checks platform media against the post's content type and platforms", () => {
    const body = buildPostBody(
      {
        text: 'Clip',
        accounts: ['tt_77aa', 'tw_4d1b'],
        platformConfigs: { TIKTOK: { privacyLevel: 'SELF_ONLY' } },
        platformMedia: { TIKTOK: { media: ['https://cdn/short.mp4'] } },
      },
      { accounts: moreAccounts, mediaUrls: ['https://cdn/long.mp4'] }
    );
    expect(body.platformMedia).toEqual([{ platform: 'TIKTOK', mediaUrls: ['https://cdn/short.mp4'] }]);

    const refused = [
      { mediaUrls: [] as string[], media: ['https://cdn/a.png'], accounts: ['tw_4d1b'] },
      { mediaUrls: ['https://cdn/long.mp4'], media: ['https://cdn/a.mp4', 'https://cdn/b.mp4'], accounts: ['tw_4d1b'] },
      { mediaUrls: ['https://cdn/long.mp4'], media: ['https://cdn/a.png'], accounts: ['tw_4d1b'] },
      { mediaUrls: ['https://cdn/a.png', 'https://cdn/b.png'], media: ['https://cdn/c.png'], accounts: ['tw_4d1b'] },
      { mediaUrls: ['https://cdn/long.mp4'], media: ['https://cdn/a.mp4'], accounts: ['li_22aa'] },
    ];
    for (const { mediaUrls, media, accounts: picked } of refused) {
      expect(
        exitCodeOf(() =>
          buildPostBody({ text: 'Hi', accounts: picked, platformMedia: { TWITTER: { media } } }, { accounts: moreAccounts, mediaUrls })
        )
      ).toBe(ExitCode.VALIDATION);
    }

    expect(
      buildPostBody(
        { text: 'Hi', accounts: ['tw_4d1b'], platformMedia: { TWITTER: { media: ['https://cdn/a.png', 'https://cdn/b.mp4'] } } },
        { accounts: moreAccounts, mediaUrls: ['https://cdn/c.png', 'https://cdn/d.png', 'https://cdn/e.png'] }
      ).platformMedia
    ).toHaveLength(1);
  });

  it('refuses thumbnails on a non-video post and aspect ratios on a video', () => {
    expect(() =>
      buildPostBody(
        { text: 'Hi', accounts: ['ig_1'], platformThumbnails: { INSTAGRAM: { thumbnailTimestampMs: 5 } } },
        { accounts: moreAccounts, mediaUrls: ['https://cdn/a.png'] }
      )
    ).toThrow(/only apply to VIDEO posts/);
    expect(() =>
      buildPostBody(
        { text: 'Hi', accounts: ['ig_1'], platformAspectRatios: { INSTAGRAM: { aspectRatio: 'SQUARE' } } },
        { accounts: moreAccounts, mediaUrls: ['https://cdn/a.mp4'] }
      )
    ).toThrow(/only apply to IMAGE and CAROUSEL posts/);
  });
});
