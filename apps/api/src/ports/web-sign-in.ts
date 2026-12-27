/**
 * Issues a one-time token that signs the web app in as a user (#2997). The mobile app asks for one
 * before opening a web page in the phone's browser, which has no session of its own.
 */
export interface IWebSignInTokenIssuer {
  /** A token the web app can redeem once, within a minute, to sign in as `userId`. */
  issue(userId: string): Promise<string>;
}
