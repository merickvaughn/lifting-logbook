/**
 * Reads which environment an Android APK's JavaScript bundle was built for (#3102), from the
 * BUNDLE_APP_ENV_MARKER string in config.ts, which build-android-release.mjs sets. Both
 * environments' API URLs are in every bundle, so the marker is the only thing that tells them apart.
 *
 *   node scripts/apk-bundle-env.js <apk>                # prints the environment and its API URL
 *   node scripts/apk-bundle-env.js <apk> production     # also fails unless it is production
 *
 * build-android-release.mjs runs the same check on every APK it builds.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, so the build script imports it and Jest requires it, as plugins/with-release-signing.js is */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BUNDLE_ENTRY = 'assets/index.android.bundle';
const MARKER = /lifting-logbook-app-env=([a-z]+);/g;

/**
 * The marker the release script puts in a bundle built for `appEnv`, as EXPO_PUBLIC_APP_ENV_MARKER.
 * It ends with `;` because Hermes stores its strings end to end, with nothing between them.
 */
function bundleMarker(appEnv) {
  return `lifting-logbook-app-env=${appEnv};`;
}

/** The bytes of one file in a zip (an APK is one), or null when the zip has no such file. */
function readZipEntry(zip, name) {
  // The end-of-central-directory record is the last 22 bytes, plus a comment of up to 64 KB.
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('Not a zip file: no end-of-central-directory record.');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('Corrupt zip central directory.');
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localHeader = zip.readUInt32LE(at + 42);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const dataStart =
        localHeader + 30 + zip.readUInt16LE(localHeader + 26) + zip.readUInt16LE(localHeader + 28);
      const data = zip.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`${name} uses zip compression method ${method}, which this reader can't read.`);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** The environment the APK's bundle was built for, or null when the bundle carries no marker. */
function bundleAppEnv(apk) {
  const bundle = readZipEntry(apk, BUNDLE_ENTRY);
  if (!bundle) throw new Error(`The APK has no ${BUNDLE_ENTRY}.`);
  const found = new Set([...bundle.toString('latin1').matchAll(MARKER)].map((m) => m[1]));
  if (found.size > 1) throw new Error(`The bundle names more than one environment: ${[...found].join(', ')}.`);
  return found.size ? [...found][0] : null;
}

/** Each environment's API URL, read from config.ts so the two can't drift apart. */
function apiUrls(configSource = fs.readFileSync(path.join(__dirname, '..', 'config.ts'), 'utf8')) {
  const urls = {};
  for (const m of configSource.matchAll(/(\w+): \{\s*apiUrl: '([^']+)'/g)) urls[m[1]] = m[2];
  if (!Object.keys(urls).length) throw new Error('Found no apiUrl entries in config.ts.');
  return urls;
}

/**
 * Checks the APK against the environment asked for. Returns a line to print; throws with the reason
 * when the bundle names no environment or the wrong one.
 */
function checkApk(apkPath, expected) {
  const env = bundleAppEnv(fs.readFileSync(apkPath));
  if (!env) {
    throw new Error(
      `${apkPath}: the bundle names no environment. It was built before #3102, or the marker in config.ts was optimised away.`,
    );
  }
  const line = `${apkPath}: built for ${env} (API ${apiUrls()[env] ?? 'unknown'})`;
  if (expected && env !== expected) throw new Error(`${line}, but ${expected} was asked for.`);
  return line;
}

module.exports = { bundleMarker, readZipEntry, bundleAppEnv, apiUrls, checkApk };

if (require.main === module) {
  const [apkPath, expected] = process.argv.slice(2);
  if (!apkPath) {
    console.error('Usage: node scripts/apk-bundle-env.js <apk> [production|staging]');
    process.exit(2);
  }
  try {
    console.log(checkApk(apkPath, expected));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
