import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const read = path => readFileSync(path, 'utf8');

test('navbar uses the footer brand mark with no purple frame', () => {
  const nav = read('src/components/layout/Navbar.tsx');
  const tile = nav.slice(nav.indexOf('Match the footer'), nav.indexOf('Wordmark & Tagline'));
  assert.match(tile, /bg-\[#111111\]/);
  assert.match(tile, /rounded-\[13px\]/);
  assert.match(tile, /src="\/logo\.svg"/);
  assert.doesNotMatch(tile, /rgba\(124|borderColor|border p-/);
  assert.match(nav, /aria-label="Scholario — Home"/);
  assert.match(read('src/components/layout/Footer.tsx'), /bg-\[#111111\] p-1\.5/);
});

test('global scrollbar policy covers root and nested containers without changing overflow', () => {
  const css = read('src/index.css');
  assert.match(css, /:root,\s*\*\s*\{\s*scrollbar-width:\s*none;\s*-ms-overflow-style:\s*none;\s*\}/);
  assert.match(css, /::-webkit-scrollbar\s*\{\s*display:\s*none;\s*width:\s*0;\s*height:\s*0;/);
  assert.doesNotMatch(css, /::-webkit-scrollbar-thumb\s*\{/);
  assert.doesNotMatch(read('src/components/common/portal-shell.css'), /scrollbar-width:\s*thin|scrollbar-color:/);
  assert.match(read('src/components/layout/Navbar.tsx'), /max-h-\[calc\(100dvh-120px\)\] overflow-y-auto/);
});
