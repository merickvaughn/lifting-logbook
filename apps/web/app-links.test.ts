/**
 * @jest-environment node
 *
 * The Android app's App Links (#3117): Android fetches /.well-known/assetlinks.json with no sign-in
 * to check that liftinglogbook.com trusts the app. The file must name the app's package and its
 * release key, and the middleware must let it through without Clerk's sign-in.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { NextRequest } from 'next/server';
import { isPublicRoute } from './middleware';

// The SHA-256 fingerprint of the release signing certificate, as `apksigner verify --print-certs`
// prints it for every production release APK (CN=Lifting Logbook, O=merickvaughn).
const RELEASE_KEY_SHA256 =
  '29:2A:60:45:CE:EB:9B:52:61:66:75:CF:8D:2C:C7:CF:48:44:26:B4:8B:AC:93:C9:DE:88:12:F0:52:A7:CE:E6';

const req = (path: string) => new NextRequest(`https://liftinglogbook.com${path}`);

describe('App Links: Digital Asset Links file', () => {
  const statements = JSON.parse(readFileSync(join(__dirname, 'public/.well-known/assetlinks.json'), 'utf8'));

  it('lets the Android app handle links, signed with the release key', () => {
    expect(statements).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.merickvaughn.liftinglogbook',
          sha256_cert_fingerprints: [RELEASE_KEY_SHA256],
        },
      },
    ]);
  });

  // spec: requirement-283
  it('is served without a sign-in, and nothing else under /.well-known is', () => {
    expect(isPublicRoute(req('/.well-known/assetlinks.json'))).toBe(true);
    expect(isPublicRoute(req('/.well-known/other.json'))).toBe(false);
    expect(isPublicRoute(req('/physique'))).toBe(false);
  });
});
