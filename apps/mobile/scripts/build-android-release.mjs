/**
 * Builds the Android release APK (#3053): the JavaScript bundled in, so the app runs with no
 * computer or Metro, signed with the release key from ~/.gradle/gradle.properties.
 *
 *   node scripts/build-android-release.mjs            # production
 *   node scripts/build-android-release.mjs staging    # staging, for testing with the test account
 *
 * It sets EXPO_PUBLIC_APP_ENV itself, because a build with the variable unset talks to staging
 * (config.ts), and a release build for daily use must talk to production. Steps and the key's
 * setup: docs/runbooks/mobile-android-dev-build.md, Release build.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import apkBundleEnv from './apk-bundle-env.js';

const { bundleMarker, checkApk } = apkBundleEnv;

const ENVIRONMENTS = ['production', 'staging'];
const appEnv = process.argv[2] ?? 'production';
if (!ENVIRONMENTS.includes(appEnv)) {
  console.error(`Unknown environment "${appEnv}". Use one of: ${ENVIRONMENTS.join(', ')}.`);
  process.exit(1);
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = path.join(projectRoot, 'android');
// EXPO_PUBLIC_APP_ENV_MARKER names the environment in the bundle, for the check after the build.
const env = {
  ...process.env,
  EXPO_PUBLIC_APP_ENV: appEnv,
  EXPO_PUBLIC_APP_ENV_MARKER: bundleMarker(appEnv),
  NODE_ENV: 'production',
};

function run(command, args, cwd) {
  console.log(`> ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: true });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Prebuild applies app.json, including the release-signing plugin, to android/.
run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], projectRoot);
// A full path: the shell may not search the working directory for commands.
const gradlew = path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
// Gradle doesn't count EXPO_PUBLIC_APP_ENV as an input of the bundle task, so after a build for the
// other environment it would call the bundle up to date and package the old one (#3102). --rerun
// makes it bundle again every time.
run(`"${gradlew}"`, [':app:createBundleReleaseJsAndAssets', '--rerun', 'assembleRelease'], androidDir);

const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
if (!existsSync(apk)) {
  console.error(`The build finished but ${apk} is missing.`);
  process.exit(1);
}
// Read the environment back from the packaged bundle, so a stale bundle fails here rather than on
// the phone.
try {
  console.log(checkApk(apk, appEnv));
} catch (err) {
  console.error(`\n${err.message}`);
  process.exit(1);
}
console.log(`\nBuilt for ${appEnv}: ${apk}`);
console.log(`Install on a phone connected by USB: adb install -r "${apk}"`);
