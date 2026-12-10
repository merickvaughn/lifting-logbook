import fs from 'fs';
import path from 'path';

// The macrocycle layout renders the routes' <main>; a page under it that renders another nests one
// landmark in another, which screen readers announce twice (#1860).
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

describe('macrocycle routes', () => {
  it('render one <main>, the layout’s', () => {
    const layout = path.join(__dirname, 'layout.tsx');
    const files = sourceFiles(__dirname);
    expect(files.length).toBeGreaterThan(10);
    const withMain = files.filter((f) => /<main[\s>]/.test(fs.readFileSync(f, 'utf8')));
    expect(withMain).toEqual([layout]);
  });
});
