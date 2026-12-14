import { PROGRAMS } from '@lifting-logbook/view-models';
import { loadProgramChoices } from './programChoices';
import { fetchCustomPrograms } from '@/lib/api';

jest.mock('@/lib/api', () => ({ fetchCustomPrograms: jest.fn() }));

const fetchCustom = fetchCustomPrograms as jest.MockedFunction<typeof fetchCustomPrograms>;
const AVAILABLE = PROGRAMS.filter((p) => p.available);
const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

/** The programs the next-macrocycle form offers (#2317). */
describe('loadProgramChoices', () => {
  afterEach(() => jest.restoreAllMocks());

  it('offers the active program first, then the custom ones, then each available catalog program once', async () => {
    fetchCustom.mockResolvedValue([
      { id: CUSTOM_ID, name: 'My Block' },
    ] as Awaited<ReturnType<typeof fetchCustomPrograms>>);
    const active = AVAILABLE[0];
    if (!active) throw new Error('the catalog has no available program');

    const choices = await loadProgramChoices(active.id, 'test');

    expect(choices[0]).toEqual({ id: active.id, name: active.name });
    expect(choices).toContainEqual({ id: CUSTOM_ID, name: 'My Block' });
    for (const p of AVAILABLE) {
      expect(choices.filter((c) => c.id === p.id)).toHaveLength(1);
    }
    expect(choices.some((c) => PROGRAMS.some((p) => p.id === c.id && !p.available))).toBe(false);
  });

  it('offers the catalog programs alone, and logs, when the custom programs cannot be read', async () => {
    fetchCustom.mockRejectedValue(new Error('down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const active = AVAILABLE[0];
    if (!active) throw new Error('the catalog has no available program');

    const choices = await loadProgramChoices(active.id, 'MacrocyclePage');

    // A data-level check the success path can't satisfy: no custom program is offered.
    expect(choices.map((c) => c.id).sort()).toEqual(AVAILABLE.map((p) => p.id).sort());
    expect(error).toHaveBeenCalledWith(
      '[MacrocyclePage] custom programs fetch failed, offering catalog programs only',
      expect.any(Error),
    );
  });
});
