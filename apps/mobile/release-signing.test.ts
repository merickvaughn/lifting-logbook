// The release-signing config plugin (#3053), run on the build.gradle shape `expo prebuild` writes
// for Expo SDK 55.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the plugin is CommonJS, as Expo loads it
const { applyReleaseSigning, PROPERTIES } = require('./plugins/with-release-signing');

const PREBUILD_GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

describe('release signing plugin', () => {
  const out: string = applyReleaseSigning(PREBUILD_GRADLE);

  it('signs the release build type with the release config and leaves debug on the debug key', () => {
    const debugType = out.slice(out.indexOf('buildTypes'), out.indexOf('release {', out.indexOf('buildTypes')));
    expect(debugType).toContain('signingConfig signingConfigs.debug');
    const releaseType = out.slice(out.indexOf('release {', out.indexOf('buildTypes')));
    expect(releaseType).toMatch(/^release \{[\s\S]*?signingConfig signingConfigs\.release/);
    expect(releaseType).not.toMatch(/^release \{[^}]*signingConfigs\.debug/);
  });

  it('reads the key from the four Gradle properties, never from the repository', () => {
    for (const p of PROPERTIES) expect(out).toContain(`findProperty('${p}')`);
    const releaseConfig = out.slice(out.indexOf('signingConfigs {'), out.indexOf('debug {'));
    expect(releaseConfig).toContain('release {');
    expect(releaseConfig).not.toMatch(/(storePassword|keyPassword|keyAlias) '/);
  });

  it('stops a release task when a signing property is missing', () => {
    expect(out).toContain("':app:assembleRelease'");
    expect(out).toContain('throw new GradleException');
  });

  it('changes nothing the second time, so prebuild can run again', () => {
    expect(applyReleaseSigning(out)).toBe(out);
  });

  it('fails loudly if a later Expo template no longer signs release with the debug key', () => {
    const changed = PREBUILD_GRADLE.replace(
      /(release \{[\s\S]*?)signingConfig signingConfigs\.debug/,
      '$1signingConfig signingConfigs.other',
    );
    expect(() => applyReleaseSigning(changed)).toThrow(/release build type/);
  });
});
