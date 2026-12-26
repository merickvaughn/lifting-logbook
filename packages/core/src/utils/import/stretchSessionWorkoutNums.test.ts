import { stretchSessionWorkoutNums } from './stretchSessionWorkoutNums';

// spec: rule-324
describe('stretchSessionWorkoutNums', () => {
  it("numbers a blank session one past the session before it, skipping the file's numbers (#1297)", () => {
    // A (blank), B (#5), C (blank), D (#6)
    expect(stretchSessionWorkoutNums([[], [5], [], [6]])).toEqual([1, 5, 7, 6]);
  });

  it('counts blank sessions before the first number up from 1', () => {
    expect(stretchSessionWorkoutNums([[], [], [3], [4]])).toEqual([1, 2, 3, 4]);
  });

  it('never gives two blank sessions, or a blank and a numbered one, the same number', () => {
    const nums = stretchSessionWorkoutNums([[], [], [], [3], [], [5], []]);
    expect(nums).toEqual([1, 2, 4, 3, 6, 5, 7]);
    expect(new Set(nums).size).toBe(nums.length);
  });

  it("gives a session with several numbers its lowest, and the next blank one past its highest", () => {
    expect(stretchSessionWorkoutNums([[2, 3], []])).toEqual([2, 4]);
  });

  it('numbers a stretch with no numbers by position', () => {
    expect(stretchSessionWorkoutNums([[], [], []])).toEqual([1, 2, 3]);
  });

  it('keeps going after a sheet stops numbering, rather than reusing its last number', () => {
    expect(stretchSessionWorkoutNums([[1], [2], [], []])).toEqual([1, 2, 3, 4]);
  });
});
