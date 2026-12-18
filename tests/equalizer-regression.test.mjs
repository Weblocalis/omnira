import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'assets/js/app.js'), 'utf8');

test('disabling EQ exits anonymous CORS playback mode', () => {
  const flatBranch = app.match(/if \(presetId === 'flat'\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(flatBranch, 'EQ flat preset branch must exist');
  assert.match(flatBranch, /if \(eqCorsEnabled && activeUrl\)/);
  assert.match(flatBranch, /swapAudioElement\(false\)/);
});

test('disabling EQ preserves podcast position after replacing audio element', () => {
  const flatBranch = app.match(/if \(presetId === 'flat'\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(flatBranch, 'EQ flat preset branch must exist');
  assert.match(flatBranch, /state\.podcastStartAt = Math\.max\(0, Number\(audio\.currentTime\) \|\| state\.podcastStartAt \|\| 0\)/);
  assert.match(flatBranch, /state\.mediaMode === 'podcast' && state\.episode/);
  assert.match(flatBranch, /audio\.src = activeUrl/);
});

test('radio EQ shutdown uses the normal playback path for HLS handling', () => {
  const flatBranch = app.match(/if \(presetId === 'flat'\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(flatBranch, 'EQ flat preset branch must exist');
  assert.match(flatBranch, /startPlayback\(true\)/);
});
