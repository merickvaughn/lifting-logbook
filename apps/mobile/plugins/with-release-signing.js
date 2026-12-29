/**
 * Expo config plugin: signs the Android release build with the app's own key (#3053).
 *
 * `npx expo prebuild` writes `android/app/build.gradle`, whose release build type signs with the
 * public debug key. This plugin adds a `release` signing config that reads the key from four
 * Gradle properties, kept outside the repository in `~/.gradle/gradle.properties`
 * (https://reactnative.dev/docs/signed-apk-android), and points the release build type at it.
 * A release task run without those properties stops with a message naming them, so a build
 * signed with the wrong key is never produced. Debug builds are unchanged.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo loads app.json plugins with require(), so this file is CommonJS
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// Release signing from ~/.gradle/gradle.properties (#3053)';

const PROPERTIES = [
  'LIFTING_LOGBOOK_RELEASE_STORE_FILE',
  'LIFTING_LOGBOOK_RELEASE_STORE_PASSWORD',
  'LIFTING_LOGBOOK_RELEASE_KEY_ALIAS',
  'LIFTING_LOGBOOK_RELEASE_KEY_PASSWORD',
];

const SIGNING_CONFIG = `signingConfigs {
        release {
            ${MARKER}
            if (findProperty('${PROPERTIES[0]}')) {
                storeFile file(findProperty('${PROPERTIES[0]}'))
                storePassword findProperty('${PROPERTIES[1]}')
                keyAlias findProperty('${PROPERTIES[2]}')
                keyPassword findProperty('${PROPERTIES[3]}')
            }
        }`;

const RELEASE_GUARD = `
${MARKER}
gradle.taskGraph.whenReady { graph ->
    def releaseTasks = [':app:assembleRelease', ':app:bundleRelease', ':app:installRelease']
    if (graph.allTasks.any { releaseTasks.contains(it.path) }) {
        def missing = [${PROPERTIES.map((p) => `'${p}'`).join(', ')}].findAll { !findProperty(it) }
        if (!missing.isEmpty()) {
            throw new GradleException("A release build needs the signing key. Set " + missing.join(', ') + " in ~/.gradle/gradle.properties: see docs/runbooks/mobile-android-dev-build.md, Release build.")
        }
    }
}
`;

/** Returns `build.gradle` with release signing added. Throws if the file's shape is unexpected. */
function applyReleaseSigning(contents) {
  if (contents.includes(MARKER)) return contents;
  if (!/signingConfigs\s*\{/.test(contents)) {
    throw new Error('with-release-signing: no signingConfigs block in android/app/build.gradle');
  }
  const releaseType = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseType.test(contents)) {
    throw new Error(
      'with-release-signing: the release build type does not sign with signingConfigs.debug in android/app/build.gradle',
    );
  }
  return (
    contents
      .replace(/signingConfigs\s*\{/, SIGNING_CONFIG)
      .replace(releaseType, '$1signingConfig signingConfigs.release') + RELEASE_GUARD
  );
}

function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('with-release-signing: expected a Groovy android/app/build.gradle');
    }
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
}

module.exports = withReleaseSigning;
module.exports.applyReleaseSigning = applyReleaseSigning;
module.exports.PROPERTIES = PROPERTIES;
