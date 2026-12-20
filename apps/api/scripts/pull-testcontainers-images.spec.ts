// The pull CI runs before apps/api's tests (#2571): the mirror.gcr.io cache first, then Docker Hub
// up to three times, and an image counts only once Docker finds it under its own name.
import { pullImage, mirrorName, tagName, testcontainersImages } from './pull-testcontainers-images';

const POSTGRES = 'postgres:16-alpine@sha256:abc';
const RYUK = 'testcontainers/ryuk:0.14.0';

// A fake docker CLI: `images` are the names `image inspect` finds; `fail` decides which commands
// throw, given the command and the image it names (the third argument of every call pullImage makes).
function fakeDocker(options: {
  images?: string[];
  fail?: (command: string, image: string) => boolean;
  onPull?: (image: string) => string[];
}) {
  const images = new Set(options.images ?? []);
  const calls: string[][] = [];
  const docker = (args: string[]) => {
    calls.push(args);
    const [command = '', , image = ''] = args;
    if (options.fail?.(command, image)) throw new Error(`docker ${args.join(' ')} failed`);
    if (command === 'image' && !images.has(image)) throw new Error('No such image');
    if (command === 'pull') for (const name of options.onPull?.(image) ?? [image]) images.add(name);
    if (command === 'tag') images.add(image);
  };
  return { docker, calls, images };
}

const pulls = (calls: string[][]) => calls.filter((c) => c[0] === 'pull').map((c) => c[2]);

describe('pullImage (#2571)', () => {
  let sleeps: number[];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };
  const log = () => undefined;

  beforeEach(() => {
    sleeps = [];
  });

  it('pulls nothing when the image is already local', async () => {
    const { docker, calls } = fakeDocker({ images: [RYUK] });

    await expect(pullImage(RYUK, { docker, sleep, log })).resolves.toBe('local');
    expect(pulls(calls)).toEqual([]);
  });

  it('takes the image from mirror.gcr.io and tags it with its Docker Hub name', async () => {
    const { docker, calls, images } = fakeDocker({});

    await expect(pullImage(RYUK, { docker, sleep, log })).resolves.toBe('mirror');
    expect(pulls(calls)).toEqual(['mirror.gcr.io/testcontainers/ryuk:0.14.0']);
    expect(images.has(RYUK)).toBe(true);
  });

  it('goes to Docker Hub when the mirror pull fails', async () => {
    const { docker, calls } = fakeDocker({ fail: (command, image) => command === 'pull' && image.startsWith('mirror.gcr.io/') });

    await expect(pullImage(RYUK, { docker, sleep, log })).resolves.toBe('docker-hub');
    expect(pulls(calls)).toEqual(['mirror.gcr.io/testcontainers/ryuk:0.14.0', RYUK]);
    expect(sleeps).toEqual([]);
  });

  it('goes to Docker Hub when the mirror copy is not found under the pinned name', async () => {
    // A pinned image is tagged without its digest; if Docker then can't find it by digest, the
    // mirror copy doesn't count.
    const { docker, calls } = fakeDocker({ onPull: (image) => (image.startsWith('mirror.gcr.io/') ? [] : [image]) });

    await expect(pullImage(POSTGRES, { docker, sleep, log })).resolves.toBe('docker-hub');
    expect(calls).toContainEqual(['tag', 'mirror.gcr.io/library/postgres:16-alpine@sha256:abc', 'postgres:16-alpine']);
    expect(pulls(calls)).toEqual(['mirror.gcr.io/library/postgres:16-alpine@sha256:abc', POSTGRES]);
  });

  it('skips the mirror for a pinned image whose tag is already on the machine, so the tag is not moved', async () => {
    const { docker, calls } = fakeDocker({ images: ['postgres:16-alpine'] });

    await expect(pullImage(POSTGRES, { docker, sleep, log })).resolves.toBe('docker-hub');
    expect(pulls(calls)).toEqual([POSTGRES]);
    expect(calls.some((c) => c[0] === 'tag')).toBe(false);
  });

  it('tries Docker Hub again after a failed pull', async () => {
    let hubPulls = 0;
    const { docker, calls } = fakeDocker({
      fail: (command, image) => command === 'pull' && (image.startsWith('mirror.gcr.io/') || ++hubPulls < 3),
    });

    await expect(pullImage(RYUK, { docker, sleep, log, attempts: 3, delayMs: 10_000 })).resolves.toBe('docker-hub');
    expect(pulls(calls).filter((image) => image === RYUK)).toHaveLength(3);
    expect(sleeps).toEqual([10_000, 10_000]);
  });

  it('gives up after the last Docker Hub attempt', async () => {
    const { docker, calls } = fakeDocker({ fail: (command) => command === 'pull' });

    await expect(pullImage(RYUK, { docker, sleep, log, attempts: 3, delayMs: 10_000 })).resolves.toBeNull();
    expect(pulls(calls)).toHaveLength(4);
    expect(sleeps).toEqual([10_000, 10_000]);
  });
});

describe('mirrorName and tagName', () => {
  it('puts official images under library/', () => {
    expect(mirrorName('postgres:16-alpine')).toBe('mirror.gcr.io/library/postgres:16-alpine');
    expect(mirrorName('docker.io/library/postgres:16')).toBe('mirror.gcr.io/library/postgres:16');
  });

  it('keeps an organisation image as it is', () => {
    expect(mirrorName(RYUK)).toBe('mirror.gcr.io/testcontainers/ryuk:0.14.0');
  });

  it('has no mirror for an image from another registry', () => {
    expect(mirrorName('ghcr.io/org/image:1')).toBeNull();
    expect(mirrorName('localhost:5000/image:1')).toBeNull();
  });

  it('drops the digest from the tag', () => {
    expect(tagName(POSTGRES)).toBe('postgres:16-alpine');
    expect(tagName(RYUK)).toBe(RYUK);
  });
});

describe('testcontainersImages', () => {
  it('names the pinned Postgres image and the Ryuk image Testcontainers would pull', () => {
    const [postgres, ryuk] = testcontainersImages();
    expect(postgres).toMatch(/^postgres:16-alpine@sha256:[0-9a-f]{64}$/);
    expect(ryuk).toMatch(/^testcontainers\/ryuk:/);
  });
});
