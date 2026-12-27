import { ForbiddenException } from '@nestjs/common';
import { WebSignInController } from './web-sign-in.controller';

// spec: requirement-279
describe('WebSignInController (#2997)', () => {
  const issue = jest.fn(async (userId: string) => `token-for-${userId}`);
  const controller = new WebSignInController({ issue });

  beforeEach(() => issue.mockClear());

  it('issues a token for a native client’s session, which carries no authorized party', async () => {
    await expect(controller.create({ id: 'user_1', email: '', provider: 'clerk' })).resolves.toEqual({
      token: 'token-for-user_1',
    });
    expect(issue).toHaveBeenCalledWith('user_1');
  });

  it('refuses a browser session token, so a leaked one can’t become a long-lived web session', async () => {
    const browser = { id: 'user_1', email: '', provider: 'clerk', authorizedParty: 'https://liftinglogbook.com' };
    await expect(controller.create(browser)).rejects.toBeInstanceOf(ForbiddenException);
    expect(issue).not.toHaveBeenCalled();
  });
});
