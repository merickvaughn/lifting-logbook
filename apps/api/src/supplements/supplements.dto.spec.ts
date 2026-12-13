import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readSupplementFile } from '@lifting-logbook/core';
import { LinkDto } from './supplements.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

/**
 * The file import's reader refuses a link `LinkDto` would, so one link can't fail a whole import
 * (#2216 review). The reader keeps its own copy of the check; this ties the two together.
 */
describe('file import links agree with LinkDto', () => {
  const LINKS = [
    'https://example.com/a',
    'https://example.co.uk/d',
    'https://10.0.0.1/c',
    'https://ünicode.com/x',
    'https://shop.example.com:8443/p?q=1',
    'http://localhost/a',
    'https://my_shop.example.com/b',
    `http://${'a'.repeat(64)}.com/`,
    `http://${'a'.repeat(63)}.com/`,
    'http://300.1.1.1/',
    'http://a.com:0/',
    'http://@a.com/',
    'http://a:b@a.com/',
    'http://a:b:c@a.com/',
    'http://a@b@c.com/',
    'https://-a.com/',
    'https://a-.com/',
    'https://example.c/',
  ];

  /** `LinkDto` accepts these, but the reader refuses a user name or password in a link on purpose. */
  const REFUSED_ON_PURPOSE = new Set(['http://a:b@a.com/']);

  it.each(LINKS)('%s', async (url) => {
    const errors = await validate(plainToInstance(LinkDto, { label: '', url }), VALIDATION_PIPE_OPTIONS);
    const read = readSupplementFile([['Product', 'Links'], ['Zinc', url]], { items: [], dayTypes: [] });
    if (!read.ok) throw new Error(read.error);
    const kept = (read.rows[0]?.details.links ?? []).length === 1;
    expect(kept).toBe(errors.length === 0 && !REFUSED_ON_PURPOSE.has(url));
  });
});
