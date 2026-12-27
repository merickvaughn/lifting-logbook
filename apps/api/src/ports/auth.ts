export interface AuthUser {
  id: string;
  email: string;
  provider: string;
  displayName?: string;
  /**
   * The origin a browser session token was issued for (Clerk's `azp` claim). A native client's
   * token has none, so its absence is how the API tells the mobile app from a browser (#2997).
   */
  authorizedParty?: string;
}

export interface IAuthProvider {
  verifyToken(token: string): Promise<AuthUser>;
}
