import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const appSource = readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const regionStart = appSource.indexOf('  function ensureRegionMap()');
const regionEnd = appSource.indexOf('  function localizedRegionName', regionStart);
const flagStart = appSource.indexOf('  function countryFlag', regionEnd);
const flagEnd = appSource.indexOf('  function formatStationCountry', flagStart);
const dominantStart = appSource.indexOf('  function dominantCountryFlag', flagEnd);
const dominantEnd = appSource.indexOf('  function formatStationCountry', dominantStart);

assert.ok(regionStart >= 0 && regionEnd > regionStart, 'country region helpers must exist');
assert.ok(flagStart >= 0 && flagEnd > flagStart, 'country flag helper must exist');
assert.ok(dominantStart >= 0 && dominantEnd > dominantStart, 'dominant language flag helper must exist');

const regionHelpers = appSource.slice(regionStart, regionEnd);
const flagHelper = appSource.slice(flagStart, flagEnd);
const dominantHelper = appSource.slice(dominantStart, dominantEnd);
const normalize = (value) => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const { countryCodeFor, countryFlag } = new Function(
  'normalize',
  'state',
  'UNSPECIFIED',
  `let regionByName = null;
   ${regionHelpers}
   ${flagHelper}
   ${dominantHelper}
   return { countryCodeFor, countryFlag, dominantCountryFlag };`
)(normalize, { worldCountries: [] }, '__unspecified__');

test('uses canonical ISO codes for French, Russian and British country names', () => {
  for (const [name, code, flag] of [
    ['France', 'FR', '🇫🇷'],
    ['Royaume-Uni', 'GB', '🇬🇧'],
    ['United Kingdom', 'GB', '🇬🇧'],
    ['Russie', 'RU', '🇷🇺'],
    ['Russia', 'RU', '🇷🇺']
  ]) {
    assert.equal(countryCodeFor(name), code, name);
    assert.equal(countryFlag(name), flag, name);
  }
});

test('normalizes legacy region codes before generating flag emoji', () => {
  for (const [legacy, canonical, flag] of [
    ['FX', 'FR', '🇫🇷'],
    ['UK', 'GB', '🇬🇧'],
    ['SU', 'RU', '🇷🇺']
  ]) {
    assert.equal(countryCodeFor(legacy), canonical, legacy);
    assert.equal(countryFlag(legacy), flag, legacy);
  }
});


test('uses the most represented station country as the language card flag', () => {
  assert.equal(dominantCountryFlag(new Map([['FR', 8], ['BE', 2]])), '🇫🇷');
  assert.equal(dominantCountryFlag(new Map([['GB', 3]])), '🇬🇧');
  assert.equal(dominantCountryFlag(new Map([['RU', 4], ['DE', 4]])), '');
  assert.equal(dominantCountryFlag(new Map()), '');
});
