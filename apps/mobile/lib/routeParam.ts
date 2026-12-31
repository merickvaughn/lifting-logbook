/** A route parameter as one string: Expo Router gives an array when the address repeats it, and this takes the first. */
export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
