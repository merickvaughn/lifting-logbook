import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchEquipment: jest.fn().mockResolvedValue({ equipment: null }),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

jest.mock('./LiftPicker', () => ({
  __esModule: true,
  default: ({
    macrocycleId,
    macrocycleNum,
    replacing,
    owned,
  }: {
    macrocycleId?: string;
    macrocycleNum: number;
    replacing?: string;
    owned?: string[];
  }) => (
    <div>
      lift-picker:{macrocycleNum}:{macrocycleId ?? 'none'}:replacing={replacing ?? 'none'}:owned=
      {owned === undefined ? 'none' : owned.join('+')}
    </div>
  ),
}));

import { fetchCustomLifts, fetchEquipment, fetchLiftCatalog, fetchWorkout } from '@/lib/api';
import LiftPickerPage from './page';

const mockedWorkout = fetchWorkout as unknown as jest.Mock;
const mockedCatalog = fetchLiftCatalog as unknown as jest.Mock;
const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;

async function renderPicker(macrocycleNum: string, query: Record<string, string>): Promise<string> {
  const element = (await LiftPickerPage({
    params: Promise.resolve({ macrocycleNum, workoutNum: '1' }),
    searchParams: Promise.resolve(query),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

describe('LiftPickerPage and the macrocycle id (#1198)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCatalog.mockResolvedValue([]);
    mockedCustomLifts.mockResolvedValue([]);
    mockedWorkout.mockResolvedValue({ macrocycleNum: 1, macrocycleId: 'mc-a', week: 1, lifts: [] });
  });

  it('sends the id Manage Lifts linked with, without reading the workout', async () => {
    expect(await renderPicker('1', { action: 'add', macrocycleId: 'mc-linked' })).toContain('lift-picker:1:mc-linked');
    expect(mockedWorkout).not.toHaveBeenCalled();
  });

  it('reads the workout for the id when the link has none', async () => {
    expect(await renderPicker('1', { action: 'add' })).toContain('lift-picker:1:mc-a');
    expect(mockedWorkout).toHaveBeenCalledWith('5-3-1', 1);
  });

  it('redirects a link with no id and an old number to the current one, keeping its query and adding the id', async () => {
    await expect(renderPicker('7', { action: 'replace', replacing: 'Dips' })).rejects.toThrow(
      'REDIRECT:/macrocycle/1/workout/1/detail/manage-lifts/pick?action=replace&replacing=Dips&macrocycleId=mc-a',
    );
  });
});

describe('LiftPickerPage and the equipment the lifter has (#2289)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCatalog.mockResolvedValue([]);
  });

  it('hands the picker the saved list, and none for no saved list', async () => {
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: ['barbell', 'rack'] });
    expect(await renderPicker('1', { action: 'add', macrocycleId: 'mc-a' })).toContain('owned=barbell+rack');
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: null });
    expect(await renderPicker('1', { action: 'add', macrocycleId: 'mc-a' })).toContain('owned=none');
  });

  it('hands the picker none, and logs it, when the read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(fetchEquipment).mockRejectedValueOnce(new Error('API down'));
    expect(await renderPicker('1', { action: 'add', macrocycleId: 'mc-a' })).toContain('owned=none');
    expect(errSpy).toHaveBeenCalledWith('[LiftPickerPage] equipment read failed, using every lift', expect.any(Error));
    errSpy.mockRestore();
  });
});

describe('LiftPickerPage and a lift stored under an id (#1780)', () => {
  const CUSTOM_ID = 'custom-lift-7f3a';

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCatalog.mockResolvedValue([]);
    mockedCustomLifts.mockResolvedValue([{ id: CUSTOM_ID, name: 'Landmine Press' }]);
  });

  it('titles the page with a custom lift’s name, and hands the picker the stored lift to replace', async () => {
    const html = await renderPicker('1', { action: 'replace', replacing: CUSTOM_ID, macrocycleId: 'mc-a' });

    expect(html).toContain('<h1 class="title">Replace Landmine Press</h1>');
    expect(html).toContain(`replacing=${CUSTOM_ID}`);
  });

  it('titles the page with the catalog name for a catalog id', async () => {
    const html = await renderPicker('1', { action: 'replace', replacing: 'barbell-row', macrocycleId: 'mc-a' });

    expect(html).toContain('<h1 class="title">Replace Barbell Row</h1>');
    expect(html).toContain('replacing=barbell-row');
  });

  it('reads no custom lifts to add a lift', async () => {
    expect(await renderPicker('1', { action: 'add', macrocycleId: 'mc-a' })).toContain('Add Lift');
    expect(mockedCustomLifts).not.toHaveBeenCalled();
  });

  it('reads no custom lifts to replace a reserved name, which can’t be a custom lift’s', async () => {
    expect(await renderPicker('1', { action: 'replace', replacing: 'Squat', macrocycleId: 'mc-a' })).toContain(
      '<h1 class="title">Replace Squat</h1>',
    );
    expect(mockedCustomLifts).not.toHaveBeenCalled();
  });

  it('shows the stored lift, and warns, when the custom lifts are slow', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedCustomLifts.mockReturnValue(new Promise(() => undefined));
    try {
      const rendered = renderPicker('1', { action: 'replace', replacing: CUSTOM_ID, macrocycleId: 'mc-a' });
      await jest.advanceTimersByTimeAsync(1500);

      expect(await rendered).toContain(`<h1 class="title">Replace ${CUSTOM_ID}</h1>`);
      expect(warnSpy).toHaveBeenCalledWith('[LiftPickerPage] custom lifts fetch slow, showing custom lifts by id');
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('shows the stored lift, and logs, when the custom lifts can’t be read', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    const html = await renderPicker('1', { action: 'replace', replacing: CUSTOM_ID, macrocycleId: 'mc-a' });

    expect(html).toContain(`<h1 class="title">Replace ${CUSTOM_ID}</h1>`);
    expect(errSpy).toHaveBeenCalledWith(
      '[LiftPickerPage] custom lifts fetch failed, showing custom lifts by id',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});
