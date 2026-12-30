import { answerMaxReset, MaxWriteRefused, type MaxResetAnswerPort } from './maxResetAnswer';

// One answer to Finish workout's training-max question, all or nothing (#3265).

const row = { recordIds: ['s1', 's2'], proposedMax: 320 };

/** The port, each call a jest mock to assert on. */
type PortMocks = {
  [K in keyof Required<MaxResetAnswerPort>]: jest.Mock<ReturnType<Required<MaxResetAnswerPort>[K]>, Parameters<Required<MaxResetAnswerPort>[K]>>;
};

function port(over: Partial<PortMocks> = {}): PortMocks {
  return {
    hold: jest.fn(async (_id: string, _holdsMax: boolean): Promise<unknown> => undefined),
    writeMax: jest.fn(async (): Promise<unknown> => undefined),
    readMax: jest.fn(async (): Promise<number | undefined> => 300),
    report: jest.fn(),
    ...over,
  };
}

describe('answerMaxReset (#3265)', () => {
  it('Yes holds every set, then writes the max', async () => {
    const p = port();
    expect(await answerMaxReset(row, true, p)).toEqual({ saved: true });
    expect(p.hold.mock.calls).toEqual([['s1', true], ['s2', true]]);
    expect(p.writeMax).toHaveBeenCalledTimes(1);
    expect(p.hold.mock.invocationCallOrder[1]).toBeLessThan(p.writeMax.mock.invocationCallOrder[0] ?? 0);
  });

  it('No holds the sets and writes no max', async () => {
    const p = port();
    expect(await answerMaxReset(row, false, p)).toEqual({ saved: true });
    expect(p.hold.mock.calls).toEqual([['s1', true], ['s2', true]]);
    expect(p.writeMax).not.toHaveBeenCalled();
  });

  it('releases the holds it made when another hold fails, and writes no max', async () => {
    const error = new Error('offline');
    const p = port({ hold: jest.fn(async (id: string, holdsMax: boolean) => (id === 's2' && holdsMax ? Promise.reject(error) : undefined)) });
    expect(await answerMaxReset(row, true, p)).toEqual({ saved: false, failed: 'hold', error });
    expect(p.hold.mock.calls).toEqual([['s1', true], ['s2', true], ['s1', false]]);
    expect(p.writeMax).not.toHaveBeenCalled();
    expect(p.report).toHaveBeenCalledWith('hold', error);
  });

  it('keeps the answer when a failed max write reads back as written', async () => {
    const p = port({ writeMax: jest.fn(async () => Promise.reject(new Error('timeout'))), readMax: jest.fn(async () => 320) });
    expect(await answerMaxReset(row, true, p)).toEqual({ saved: true });
    expect(p.hold.mock.calls.filter(([, holdsMax]) => !holdsMax)).toEqual([]);
  });

  it.each([
    ['reads back the old max', async (): Promise<number | undefined> => 300],
    ['reads back no max', async (): Promise<number | undefined> => undefined],
    ['fails to read back', async (): Promise<number | undefined> => Promise.reject(new Error('offline'))],
  ])('releases the holds when a failed max write %s', async (_name, readMax) => {
    const error = new Error('timeout');
    const p = port({ writeMax: jest.fn(async () => Promise.reject(error)), readMax: jest.fn(readMax) });
    expect(await answerMaxReset(row, true, p)).toEqual({ saved: false, failed: 'writeMax', error });
    expect(p.hold.mock.calls.slice(2)).toEqual([['s1', false], ['s2', false]]);
  });

  it('reads nothing back after a write the API refused, and releases the holds', async () => {
    const error = new MaxWriteRefused('conflict');
    const p = port({ writeMax: jest.fn(async () => Promise.reject(error)) });
    expect(await answerMaxReset(row, true, p)).toEqual({ saved: false, failed: 'writeMax', error });
    expect(p.readMax).not.toHaveBeenCalled();
    expect(p.hold.mock.calls.slice(2)).toEqual([['s1', false], ['s2', false]]);
  });

  it('reports a release that fails, and still says the answer failed', async () => {
    const p = port({
      hold: jest.fn(async (_id: string, holdsMax: boolean) => (holdsMax ? undefined : Promise.reject(new Error('gone')))),
      writeMax: jest.fn(async () => Promise.reject(new Error('timeout'))),
    });
    expect(await answerMaxReset(row, true, p)).toMatchObject({ saved: false, failed: 'writeMax' });
    expect(p.report).toHaveBeenCalledWith('release', expect.any(Error));
  });
});
