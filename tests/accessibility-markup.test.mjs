import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function attributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
      .map((match) => [match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ''])
  );
}

test('index.html contains no duplicate IDs', () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/gi)].map((match) => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual([...new Set(duplicates)], [], 'IDs must be unique');
});

test('visible form controls have an accessible name', () => {
  const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)];
  const unlabeled = [];

  for (const match of controls) {
    const tag = match[0];
    const attrs = attributes(tag);
    const type = (attrs.type || '').toLowerCase();
    const classes = (attrs.class || '').split(/\s+/);
    if (type === 'hidden' || classes.includes('d-none')) continue;

    const id = attrs.id;
    const explicitlyNamed = Boolean(attrs['aria-label']?.trim() || attrs['aria-labelledby']?.trim());
    const hasForLabel = id && [...html.matchAll(/<label\b[^>]*>/gi)]
      .some((label) => attributes(label[0]).for === id);
    const previousLabelStart = html.lastIndexOf('<label', match.index);
    const previousLabelEnd = html.lastIndexOf('</label>', match.index);
    const wrappedByLabel = previousLabelStart > previousLabelEnd;

    if (!explicitlyNamed && !hasForLabel && !wrappedByLabel) {
      unlabeled.push(id || tag);
    }
  }

  assert.deepEqual(unlabeled, [], 'Every visible input, select, and textarea needs a label or ARIA name');
});

test('all images declare alternative text', () => {
  const images = [...html.matchAll(/<img\b[^>]*>/gi)];
  const missingAlt = images.filter((match) => !Object.hasOwn(attributes(match[0]), 'alt'));
  assert.equal(missingAlt.length, 0, 'Every image must declare alt text (empty is valid for decorative images)');
});
