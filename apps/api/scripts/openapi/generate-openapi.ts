import fs from 'node:fs';
import path from 'node:path';

/**
 * Writes the API's OpenAPI document to apps/api/openapi/v1.json, or with `--check`, fails when the
 * committed copy differs from what the code generates (#1660). CI runs the check.
 *
 *   npm run openapi -w @lifting-logbook/api          # regenerate
 *   npm run openapi:check -w @lifting-logbook/api    # the CI drift check
 */
export const SPEC_PATH = path.resolve(__dirname, '../../openapi/v1.json');
const REMEDY = 'npm run openapi -w @lifting-logbook/api';

async function main(): Promise<void> {
  // Building AppModule needs no database or Clerk key, and must not start the OTel SDK. Without a
  // database URL the repository factory uses its in-memory adapters, so a URL in the developer's
  // shell can't make the build connect to Postgres. Without a Clerk key the API starts only with the
  // AUTH_PROVIDER=dev opt-in (#1620); the auth provider doesn't affect the document.
  process.env.OTEL_SDK_AUTOSTART = 'false';
  delete process.env.CLERK_SECRET_KEY;
  process.env.AUTH_PROVIDER = 'dev';
  delete process.env.DATABASE_URL;
  delete process.env.SYSTEM_DATABASE_URL;
  const { buildOpenApiDocument } = await import('./build-document');
  const generated = `${JSON.stringify(await buildOpenApiDocument(), null, 2)}\n`;
  const relative = path.relative(path.resolve(__dirname, '../../../..'), SPEC_PATH).split(path.sep).join('/');

  if (!process.argv.includes('--check')) {
    fs.mkdirSync(path.dirname(SPEC_PATH), { recursive: true });
    fs.writeFileSync(SPEC_PATH, generated);
    console.log(`Wrote ${relative}`);
    return;
  }

  const committed = fs.existsSync(SPEC_PATH) ? fs.readFileSync(SPEC_PATH, 'utf8').replace(/\r\n/g, '\n') : '';
  if (committed === generated) {
    console.log(`${relative} matches the API.`);
    return;
  }
  console.error(`${relative} is out of date: the API's routes or types changed without regenerating it.`);
  for (const line of describeDrift(committed, generated)) console.error(`  ${line}`);
  console.error(`\nRun \`${REMEDY}\` and commit ${relative}.`);
  process.exitCode = 1;
}

/** Which paths and schemas differ, so the failure says where to look. */
export function describeDrift(committedText: string, generatedText: string): string[] {
  if (!committedText) return ['The file is missing.'];
  let committed: Record<string, Record<string, unknown>>;
  try {
    committed = JSON.parse(committedText);
  } catch {
    return ['The committed file is not valid JSON.'];
  }
  const generated = JSON.parse(generatedText) as typeof committed;
  const differ = (section: (doc: typeof committed) => Record<string, unknown> | undefined, label: string) => {
    const before = section(committed) ?? {};
    const after = section(generated) ?? {};
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .sort()
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      .map((key) => `${label} ${key}: ${!(key in before) ? 'added' : !(key in after) ? 'removed' : 'changed'}`);
  };
  const lines = [
    ...differ((d) => d.paths, 'path'),
    ...differ((d) => d.components?.schemas as Record<string, unknown> | undefined, 'schema'),
  ];
  return lines.length > 0 ? lines : ['Formatting or document-level fields differ.'];
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
