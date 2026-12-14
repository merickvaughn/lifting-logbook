import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readSupplementFile } from '@lifting-logbook/core';
import { LinkDto } from './supplements.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

/**
 * The file import's reader keeps only links `LinkDto` accepts, so one link can't fail a whole
 * import (#2216 review). The reader's check is its own, deliberately narrower: a link it refuses
 * is named on its row, which is safe; a link it keeps that the API refuses is not.
 */
describe('file import links pass LinkDto', () => {
  const kept = (url: string) => {
    const read = readSupplementFile([['Product', 'Links'], ['Zinc', url]], { items: [], dayTypes: [] });
    if (!read.ok) throw new Error(read.error);
    return (read.rows[0]?.details.links ?? []).length === 1;
  };
  const accepted = async (url: string) => (await validate(plainToInstance(LinkDto, { label: '', url }), VALIDATION_PIPE_OPTIONS)).length === 0;

  // Hosts built from the pieces that have tripped the check: octet forms, label lengths, scripts
  // and look-alike characters, hyphens, endings, user info and ports.
  const OCTETS = ['0', '1', '01', '010', '99', '100', '199', '200', '249', '250', '255', '256', '300', '999'];
  const LABELS = ['a', 'ab', 'a-b', '-a', 'a-', 'a_b', 'a'.repeat(63), 'a'.repeat(64), 'ünicode', 'ａｂ', '𝒜𝒜', '𝒜'.repeat(32), 'xn--nicode-2ya', '1a', 'A'];
  const ENDINGS = ['com', 'co', 'c', 'COM', 'xn--p1ai', 'ｃｏｍ', '𝒜𝒜', 'рф', '123', 'c0m'];
  const hosts = [
    ...OCTETS.flatMap((o) => [`${o}.1.1.1`, `1.1.1.${o}`]),
    ...LABELS.flatMap((l) => ENDINGS.map((e) => `${l}.${e}`)),
    'localhost',
    'a.b.c.example.com',
  ];
  const LINKS = [
    ...hosts.map((h) => `https://${h}/x`),
    'https://example.com:8443/p?q=1',
    'http://a.com:0/',
    'http://@a.com/',
    'http://a:b@a.com/',
    'http://a:b:c@a.com/',
    'http://a@b@c.com/',
  ];

  it('keeps only links LinkDto accepts', async () => {
    const wrong: string[] = [];
    for (const url of LINKS) if (kept(url) && !(await accepted(url))) wrong.push(url);
    expect(wrong).toEqual([]);
  });

  it('keeps the plain links a lifter writes', () => {
    for (const url of ['https://example.com/a', 'https://shop.example.co.uk/p?q=1', 'https://10.0.0.1/c', 'https://xn--nicode-2ya.com/x']) {
      expect(kept(url)).toBe(true);
    }
  });
});
