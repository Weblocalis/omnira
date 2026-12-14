import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  const LANGUAGE_CODES = new Map([');
const end = source.indexOf('  function isHttpUrl', start);
assert.ok(start >= 0 && end > start, 'language localization helpers must exist');

const helpers = source.slice(start, end);
const state = { langLabels: new Map([['unknown language', 'Unknown Language']]) };
const buildLabel = (locale) => new Function(
  'state', 'loc', 'tr', 'INSTRUMENTAL_KEY',
  `${helpers}
   return langLabel;`
)(state, () => locale, (key) => key === 'lang.instrumental' ? 'Instrumental (no lyrics)' : key, '__instrumental__');

test('localizes known language names to French', () => {
  const label = buildLabel('fr');
  assert.equal(label('french'), 'Français');
  assert.equal(label('english'), 'Anglais');
  assert.equal(label('german'), 'Allemand');
  assert.equal(label('arabic'), 'Arabe');
});

test('keeps language names in English when the interface is English', () => {
  const label = buildLabel('en');
  assert.equal(label('french'), 'French');
  assert.equal(label('english'), 'English');
  assert.equal(label('russian'), 'Russian');
});

test('preserves instrumental and unknown catalogue labels', () => {
  const label = buildLabel('fr');
  assert.equal(label('__instrumental__'), 'Instrumental (no lyrics)');
  assert.equal(label('unknown language'), 'Unknown Language');
});
