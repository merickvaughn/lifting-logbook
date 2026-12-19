import { liftTitleName, pageTitle } from '../page-title';
import { loadCustomLiftNames } from '../loadWorkoutPlan';

jest.mock('../loadWorkoutPlan', () => ({ loadCustomLiftNames: jest.fn() }));
const loadCustom = jest.mocked(loadCustomLiftNames);

describe('pageTitle (#2523)', () => {
  it("puts the page's name first and the app last", () => {
    expect(pageTitle('Timer', 'Workout 3')).toBe('Timer — Workout 3 — Lifting Logbook');
    expect(pageTitle('Programs')).toBe('Programs — Lifting Logbook');
  });
});

describe('liftTitleName (#2523)', () => {
  beforeEach(() => loadCustom.mockReset());

  it("names a catalog lift stored by its id from the catalog, asking only about the lift it was given", async () => {
    loadCustom.mockResolvedValue([]);
    await expect(liftTitleName('back-squat')).resolves.toBe('Back Squat');
    expect(loadCustom).toHaveBeenCalledWith(['back-squat'], 'PageTitle');
  });

  it("names a custom lift by the name the lifter gave it", async () => {
    loadCustom.mockResolvedValue([{ id: 'c-123', name: 'Zercher Hold' }]);
    await expect(liftTitleName('c-123')).resolves.toBe('Zercher Hold');
  });

  it('shows a custom lift by its id when its name could not be read', async () => {
    loadCustom.mockResolvedValue([]);
    await expect(liftTitleName('c-123')).resolves.toBe('c-123');
  });
});
