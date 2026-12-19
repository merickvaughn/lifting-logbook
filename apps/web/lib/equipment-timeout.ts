/**
 * How long a screen waits for the lifter's equipment before going on without it: the workout
 * page's marks (#2288), and the focus pools and Add Lift order (#2289), on the server and in the
 * browser. At 1.5 s a busy server dropped the marks in the usability test (#2288).
 */
export const EQUIPMENT_TIMEOUT_MS = 3000;
