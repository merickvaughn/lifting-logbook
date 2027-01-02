import { TIMER_SOUNDS } from '@lifting-logbook/core';

import { TIMER_SOUND_RECIPES, alertWantsSound, countdownText, cueSeconds } from './timerSounds';

// spec: requirement-361
describe('the timer’s sounds as data (#1584, #3082)', () => {
  it('has a recipe for every sound but None, and the start chime', () => {
    for (const sound of TIMER_SOUNDS) {
      if (sound === 'none') continue;
      expect([sound, TIMER_SOUND_RECIPES[sound].length > 0]).toEqual([sound, true]);
    }
    expect(TIMER_SOUND_RECIPES.start.length).toBe(1);
  });

  it('keeps each cue’s tones sounding at once between 0.8 and 1 at full volume, so nothing clips', () => {
    for (const [cue, tones] of Object.entries(TIMER_SOUND_RECIPES)) {
      // The loudest moment is a tone's start: the peaks of every tone sounding then.
      const sounding = (at: number) => tones.filter((tone) => tone.at <= at && at < tone.at + tone.dur);
      const loudest = Math.max(...tones.map(({ at }) => sounding(at).reduce((sum, tone) => sum + tone.peak, 0)));
      expect([cue, loudest <= 1 && loudest >= 0.8]).toEqual([cue, true]);
    }
  });

  it('damps each bell strike when the next one lands, and rings the last one out', () => {
    const bell3 = TIMER_SOUND_RECIPES['bell-3'];
    const fundamentals = bell3.filter((tone) => tone.hz === 1500);
    expect(fundamentals.map((tone) => [tone.at, tone.dur])).toEqual([
      [0, 0.4],
      [0.4, 0.4],
      [0.8, 1.6],
    ]);
  });

  it('builds the buzzer from held square waves and the whistle from held notes', () => {
    expect(TIMER_SOUND_RECIPES.buzzer.every((tone) => tone.wave === 'square' && tone.hold)).toBe(true);
    expect(TIMER_SOUND_RECIPES.whistle.every((tone) => tone.wave === 'sine' && tone.hold)).toBe(true);
    expect(TIMER_SOUND_RECIPES.bell.every((tone) => !tone.hold)).toBe(true);
  });

  it('says how long a cue sounds', () => {
    expect(cueSeconds('none')).toBe(0);
    expect(cueSeconds('beep')).toBeCloseTo(0.4);
    expect(cueSeconds('bell')).toBeCloseTo(1.6);
    expect(cueSeconds('bell-2')).toBeCloseTo(0.4 + 1.6);
    expect(cueSeconds('whistle')).toBeCloseTo(6 * 0.07);
  });

  it('sounds for Both and Beep only', () => {
    expect(['Both', 'Beep', 'Vibrate', 'Silent'].map((mode) => alertWantsSound(mode as 'Both'))).toEqual([true, true, false, false]);
  });

  it('writes a countdown as the settings show it', () => {
    expect(countdownText(0)).toBe('Off');
    expect(countdownText(3)).toBe('3 s');
  });
});
