import { ENVIRONMENTS } from './config';
import { signedInWebUrl } from './open-web';

const WEB = ENVIRONMENTS.staging.webUrl;

// spec: requirement-326
describe('signedInWebUrl (#3321)', () => {
  it('carries the app’s user id next to the token, so the web can tell whether its account matches', () => {
    expect(signedInWebUrl('/settings/physique', 'a.b-c', 'user_2abc')).toBe(
      `${WEB}/sign-in/from-app?to=%2Fsettings%2Fphysique#ticket=a.b-c&user=user_2abc`,
    );
  });

  it('leaves the hint out when the app has no user id, so the web asks', () => {
    expect(signedInWebUrl('/settings/physique', 'a.b-c', null)).toBe(
      `${WEB}/sign-in/from-app?to=%2Fsettings%2Fphysique#ticket=a.b-c`,
    );
  });
});
