// The APK environment check (#3102), run on zips built here: an APK is a zip, and the release build
// stores its bundle uncompressed, but the reader handles deflated entries too.
import zlib from 'node:zlib';
import { ENVIRONMENTS } from './config';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the script is CommonJS, so Node runs it directly
const { bundleMarker, readZipEntry, bundleAppEnv, apiUrls } = require('./scripts/apk-bundle-env');

/** A zip of the given files, each stored or deflated. */
function zip(files: { name: string; content: string; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, content, deflate } of files) {
    const raw = Buffer.from(content, 'latin1');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const BUNDLE = 'assets/index.android.bundle';

describe('APK bundle environment check', () => {
  it('reads a stored and a deflated file, and null for a missing one', () => {
    const apk = zip([
      { name: 'classes.dex', content: 'dex bytes' },
      { name: BUNDLE, content: 'stored bundle' },
      { name: 'assets/other.txt', content: 'deflated text', deflate: true },
    ]);
    expect(readZipEntry(apk, BUNDLE).toString()).toBe('stored bundle');
    expect(readZipEntry(apk, 'assets/other.txt').toString()).toBe('deflated text');
    expect(readZipEntry(apk, 'missing')).toBeNull();
  });

  it('reads the environment from the marker, among the other environment URLs', () => {
    const both = `${ENVIRONMENTS.staging.apiUrl}\0${ENVIRONMENTS.production.apiUrl}`;
    expect(bundleAppEnv(zip([{ name: BUNDLE, content: `${both}\0lifting-logbook-app-env=production\0` }]))).toBe(
      'production',
    );
    expect(bundleAppEnv(zip([{ name: BUNDLE, content: `${both}\0lifting-logbook-app-env=staging` }]))).toBe(
      'staging',
    );
  });

  it('finds no environment in a bundle without the marker, and refuses one naming two', () => {
    expect(bundleAppEnv(zip([{ name: BUNDLE, content: ENVIRONMENTS.production.apiUrl }]))).toBeNull();
    expect(() =>
      bundleAppEnv(
        zip([{ name: BUNDLE, content: 'lifting-logbook-app-env=staging lifting-logbook-app-env=production' }]),
      ),
    ).toThrow('more than one environment');
    expect(() => bundleAppEnv(zip([{ name: 'classes.dex', content: 'x' }]))).toThrow(`no ${BUNDLE}`);
  });

  it("reads back the marker the release script writes, for each of config.ts's environments", () => {
    for (const env of Object.keys(ENVIRONMENTS)) {
      expect(bundleAppEnv(zip([{ name: BUNDLE, content: `x\0${bundleMarker(env)}\0y` }]))).toBe(env);
    }
  });

  it("reads every environment's API URL from config.ts", () => {
    expect(apiUrls()).toEqual(
      Object.fromEntries(Object.entries(ENVIRONMENTS).map(([name, env]) => [name, env.apiUrl])),
    );
  });
});
