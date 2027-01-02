import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

/**
 * #3302, #3461: an import's time is shown in the lifter's zone. Jest ignores a mid-process
 * `process.env.TZ` change on this repo's Windows setup (CLAUDE.md → Testing), so each zone runs
 * in a fresh child process with TZ set at launch (tests/support/localDateTimeTzChild.js).
 */
function formatIn(tz: string, iso: string): { offset: number; formatted: string } {
  const child = path.join(__dirname, '..', 'tests', 'support', 'localDateTimeTzChild.js');
  const result = spawnSync(process.execPath, [child, iso], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`localDateTimeTzChild.js exited ${String(result.status)} in ${tz}.\n${result.stdout}\n${result.stderr}`);
  }
  return JSON.parse(result.stdout) as { offset: number; formatted: string };
}

// 01:27 UTC on 30 December: still the evening of 29 December in Los Angeles (PST, UTC-8).
const EVENING_IN_LA = '2026-12-30T01:27:00.000Z';

// spec: requirement-365
describe('localDateTime in a child process per zone', () => {
  it('gives an evening import in Los Angeles its local, earlier date', () => {
    const { offset, formatted } = formatIn('America/Los_Angeles', EVENING_IN_LA);
    expect(offset).toBe(480);
    expect(formatted).toBe('2026-12-29 17:27');
  });

  it('gives the same instant the next local day east of UTC', () => {
    expect(formatIn('Pacific/Auckland', EVENING_IN_LA).formatted).toBe('2026-12-30 14:27');
  });

  it('matches the UTC time in UTC', () => {
    expect(formatIn('UTC', EVENING_IN_LA).formatted).toBe('2026-12-30 01:27');
  });
});
