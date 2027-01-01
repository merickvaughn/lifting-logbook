import { render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { PhysiqueCheckResponse } from '@lifting-logbook/types';
import { PHYSIQUE_SETTING_KINDS } from '@lifting-logbook/types/values';
import { PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, PHYSIQUE_PROFESSIONAL_NOTE } from '@lifting-logbook/view-models/physique';
import { fetchPhysique } from '@/lib/api';
import PhysiquePage from './page';
import { BICEPS_BLOCK, physiqueFixture } from './physiqueFixture';

jest.mock('@/lib/api', () => ({ fetchPhysique: jest.fn() }));
jest.mock('@/lib/preferences', () => ({ getPreferredLengthUnit: jest.fn().mockResolvedValue('cm') }));
jest.mock('@/lib/userToday', () => ({ getUserToday: jest.fn().mockResolvedValue('2026-12-14') }));

const mockFetch = jest.mocked(fetchPhysique);

async function renderPage() {
  render((await PhysiquePage()) as ReactElement);
}

const findings = () => within(screen.getByRole('region', { name: 'Findings' })).getAllByRole('listitem').filter((li) => li.id.startsWith('finding-'));

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue(physiqueFixture());
});

describe('PhysiquePage (#2276)', () => {
  it("reads the findings for the lifter's day and ranks them largest first", async () => {
    await renderPage();
    expect(mockFetch).toHaveBeenCalledWith('2026-12-14');
    expect(findings().map((li) => within(li).getByRole('heading').textContent)).toEqual([
      '1. Forearm, leftLeft and right',
      '2. Upper arm, leftLeft and right',
      '3. ThighChange over time',
    ]);
    const arm = findings()[1];
    if (!arm) throw new Error('no arm finding');
    expect(arm).toHaveTextContent('Left 36.0 cm, right 38.5 cm: 6.5% apart on 2026-12-01');
    expect(arm).toHaveTextContent('Reference: Left and right within 3% of the larger side. Source: Tape repeats');
  });

  it('offers Start a focus block for each focus area, which opens focus setup filled in', async () => {
    await renderPage();
    const thigh = findings()[2];
    if (!thigh) throw new Error('no thigh finding');
    expect(within(thigh).getByRole('link', { name: 'Start a Quads focus block' })).toHaveAttribute('href', '/programs/focus?area=Quads');
    expect(within(thigh).getByRole('link', { name: 'Start a Hamstrings focus block' })).toHaveAttribute(
      'href',
      '/programs/focus?area=Hamstrings',
    );
  });

  it('links to the area’s active or queued block instead of offering a new one', async () => {
    mockFetch.mockResolvedValue(physiqueFixture({ bicepsBlock: BICEPS_BLOCK }));
    await renderPage();
    const arm = findings()[1];
    if (!arm) throw new Error('no arm finding');
    expect(within(arm).queryByRole('link', { name: 'Start a Biceps focus block' })).not.toBeInTheDocument();
    expect(within(arm).getByRole('link', { name: 'Open the Biceps focus block' })).toHaveAttribute(
      'href',
      '/programs/focus?block=block-biceps',
    );
    expect(arm).toHaveTextContent('Biceps already has a focus block, running Dec 1 – Dec 31, 2026.');
    // Triceps has none, so it is still offered.
    expect(within(arm).getByRole('link', { name: 'Start a Triceps focus block' })).toBeInTheDocument();

    mockFetch.mockResolvedValue(physiqueFixture({ bicepsBlock: { ...BICEPS_BLOCK, status: 'queued', rangeStart: '2027-01-01', rangeEnd: '2027-01-31' } }));
    document.body.innerHTML = '';
    await renderPage();
    expect(findings()[1]).toHaveTextContent('Biceps already has a focus block, queued Jan 1 – Jan 31, 2027.');
  });

  it('always shows the not-a-health-assessment line, and the check-with-a-professional line only past a 10% gap', async () => {
    await renderPage();
    const section = screen.getByRole('region', { name: 'Findings' });
    expect(section).toHaveTextContent(PHYSIQUE_NOT_A_HEALTH_ASSESSMENT);
    expect(section).toHaveTextContent(PHYSIQUE_PROFESSIONAL_NOTE);

    document.body.innerHTML = '';
    mockFetch.mockResolvedValue(physiqueFixture({ noLargeGap: true }));
    await renderPage();
    const without = screen.getByRole('region', { name: 'Findings' });
    expect(without).toHaveTextContent(PHYSIQUE_NOT_A_HEALTH_ASSESSMENT);
    expect(without).not.toHaveTextContent(PHYSIQUE_PROFESSIONAL_NOTE);
  });

  it('names the measurements and settings each check needs under What’s missing, linking to where each is set', async () => {
    await renderPage();
    const items = within(screen.getByRole('region', { name: 'What’s missing' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Mid-thigh, left: Not recorded yet. Needed for: Left and right.',
      'Mid-thigh, right: Not recorded yet. Needed for: Left and right.',
      'Frame check areas: Choose at least one area in Physique settings. Needed for: Size against frame.',
      'Mid-thigh: Not recorded yet. Needed for: Ratio between areas.',
    ]);
    expect(within(items[0] as HTMLElement).getByRole('link')).toHaveAttribute('href', '/history?tab=measurements#measurements-heading');
    expect(within(items[2] as HTMLElement).getByRole('link')).toHaveAttribute('href', '/settings/physique');
  });

  it('puts every area’s findings in the table and the body map too', async () => {
    await renderPage();
    const table = screen.getByRole('table');
    const arm = within(table).getByRole('rowheader', { name: 'Upper arm' }).closest('tr') as HTMLElement;
    expect(within(arm).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      // Recorded to two decimals, so shown to two (#3366); the mean of the two sides on one date, so it says so.
      '37.25 cm, 2026-12-01 (average of left and right)',
      '36.0 cm, 2026-12-01',
      '38.5 cm, 2026-12-01',
      '—none',
      '—none',
    ]);
    const map = screen.getByRole('list', { name: 'Body map areas' });
    expect(within(map).getByRole('button', { name: 'Upper arm, left: 1 finding (Left and right)' })).toBeInTheDocument();
    expect(within(map).getByRole('button', { name: 'Thigh, right: 1 finding (Change over time)' })).toBeInTheDocument();
  });

  it('says which checks are on and off', async () => {
    const settings = physiqueFixture().settings;
    mockFetch.mockResolvedValue(physiqueFixture({ settings: { ...settings, change: { ...settings.change, enabled: false } } }));
    await renderPage();
    const checks = screen.getByRole('heading', { name: 'Checks' }).nextElementSibling as HTMLElement;
    expect(checks).toHaveTextContent('Left and rightOn, 2 findings');
    expect(checks).toHaveTextContent('Change over timeOff in Physique settings');
  });

  it('says a check that is on and missing an input has no findings so far, without claiming a comparison (#2276 usability re-run, #2385, #3366)', async () => {
    await renderPage();
    const checks = screen.getByRole('heading', { name: 'Checks' }).nextElementSibling as HTMLElement;
    // The fixture's frame check is on with no area chosen, which What's missing lists.
    expect(checks).toHaveTextContent(
      'Size against frameOn, no findings so far; What’s missing lists what it still needs',
    );
    expect(checks).not.toHaveTextContent(/Size against frameOn, no findings(?! so far)/);
  });

  it('links a web address in a finding’s source, without the sentence’s closing punctuation (#2385)', async () => {
    const response = physiqueFixture();
    const [first, ...rest] = response.checks.leftRight.findings;
    if (!first) throw new Error('no left/right finding');
    // An address that ends its sentence, as the change check's fat-correction source does.
    const source = 'Durnin J. V. and Womersley J., Br J Nutr 32 (1974); see https://doi.org/10.1093/ajcn/26.9.912.';
    mockFetch.mockResolvedValue({ ...response, checks: { ...response.checks, leftRight: { ...response.checks.leftRight, findings: [{ ...first, source }, ...rest] } } });
    await renderPage();
    const link = within(screen.getByRole('region', { name: 'Findings' })).getByRole('link', {
      name: 'https://doi.org/10.1093/ajcn/26.9.912',
    });
    expect(link).toHaveAttribute('href', 'https://doi.org/10.1093/ajcn/26.9.912');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.closest('li')).toHaveTextContent('26.9.912.');
  });

  it('renders with no measurements: no findings, and what each check needs', async () => {
    mockFetch.mockResolvedValue(physiqueFixture({ empty: true }));
    await renderPage();
    expect(screen.getByRole('region', { name: 'Findings' })).toHaveTextContent(
      'No findings: nothing the checks could compare is outside the limits set in Physique settings. Some checks need a measurement or a setting first; they’re listed under What’s missing, at the end of this page.',
    );
    expect(screen.getByRole('region', { name: 'Findings' })).toHaveTextContent(PHYSIQUE_NOT_A_HEALTH_ASSESSMENT);
    const missing = within(screen.getByRole('region', { name: 'What’s missing' }));
    expect(missing.getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(missing.getByRole('link', { name: 'Weight' })).toHaveAttribute('href', '/history?tab=measurements#weight-heading');
    expect(within(screen.getByRole('list', { name: 'Body map areas' })).getByRole('button', { name: 'Chest: not measured yet' })).toBeInTheDocument();
  });

  it.each([
    ['only measurements', false, 'Some checks need more measurements first; they’re listed under What’s missing, at the end of this page.'],
    ['only a setting', true, 'Some checks need a setting changed first; they’re listed under What’s missing, at the end of this page.'],
  ])('with no findings and %s missing, says which (#2276)', async (_, setting, sentence) => {
    const empty = physiqueFixture({ empty: true });
    const keep = <F,>(check: PhysiqueCheckResponse<F>): PhysiqueCheckResponse<F> => ({
      ...check,
      missing: check.missing.filter((m) => PHYSIQUE_SETTING_KINDS.some((k) => k === m.kind) === setting),
    });
    const { leftRight, frame, ratio, change } = empty.checks;
    mockFetch.mockResolvedValue({
      ...empty,
      checks: { leftRight: keep(leftRight), frame: keep(frame), ratio: keep(ratio), change: keep(change) },
    });
    await renderPage();
    expect(screen.getByRole('region', { name: 'Findings' })).toHaveTextContent(sentence);
  });

  it('shows the check-with-a-professional line for a measured gap above 10% that the threshold doesn’t flag (#2276)', async () => {
    const settings = physiqueFixture().settings;
    mockFetch.mockResolvedValue(physiqueFixture({ settings: { ...settings, leftRight: { enabled: true, thresholdPercent: 15 } } }));
    await renderPage();
    const section = screen.getByRole('region', { name: 'Findings' });
    expect(within(section).queryByRole('heading', { name: /Forearm/ })).not.toBeInTheDocument();
    expect(section).toHaveTextContent(PHYSIQUE_PROFESSIONAL_NOTE);
  });

  it('opens with the intro sentence', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Physique', level: 1 }).nextElementSibling).toHaveTextContent(
      'Compares your body measurements four ways: your left side with your right, each area with the size your height, wrists and ankles predict, one area with another, and each area with its own past. When an area falls behind, it suggests a focus block: a few weeks of extra work for that area.',
    );
  });

  it('says so when the findings could not be read, logging the error message only', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockFetch.mockRejectedValue(new Error('API 500'));
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('We couldn’t load your physique findings just now.');
    expect(screen.queryByRole('region', { name: 'Findings' })).not.toBeInTheDocument();
    expect(error).toHaveBeenCalledWith('[PhysiquePage] physique fetch failed', 'API 500');
    error.mockRestore();
  });

  it('links to recording measurements, a weigh-in and Physique settings', async () => {
    await renderPage();
    expect(screen.getByRole('link', { name: 'Record measurements' })).toHaveAttribute('href', '/history?tab=measurements#measurements-heading');
    expect(screen.getByRole('link', { name: 'Record a weigh-in' })).toHaveAttribute('href', '/history?tab=measurements#weight-heading');
    expect(screen.getByRole('link', { name: 'Physique settings' })).toHaveAttribute('href', '/settings/physique');
  });

  // spec: requirement-268
  it('links to a weigh-in when the findings could not be read (#2842)', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockFetch.mockRejectedValue(new Error('API 500'));
    await renderPage();
    expect(screen.getByRole('link', { name: 'Record a weigh-in' })).toHaveAttribute('href', '/history?tab=measurements#weight-heading');
    error.mockRestore();
  });
});
