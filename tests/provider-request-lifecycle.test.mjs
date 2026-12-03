import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const background = await readFile(new URL('../src/pages/background/index.ts', import.meta.url), 'utf8');
const google = await readFile(new URL('../src/pages/content/components/google/index.tsx', import.meta.url), 'utf8');

test('does not send an early error when the same backend request is already in flight', () => {
  assert.match(background, /providerRequestTracker\.claim\(requestId\)/);
  assert.match(background, /claim\.kind === "in-flight"\) return/);
  assert.doesNotMatch(background, /A request with this requestId is already in progress/);
  assert.match(background, /providerRequestTracker\.complete\(requestId, message\)/);
  assert.match(background, /if \(isError\) providerRequestTracker\.release\(requestId\)/);
});

test('caches completed request IDs so a duplicate delivery cannot upload the image twice', () => {
  assert.match(background, /claim\.kind === "completed"/);
  assert.match(background, /settleProviderResponse\(msg\.requestId, msg\.content\)/);
});

test('lets Google finish before the background provider-response deadline', () => {
  const backgroundTimeout = Number(background.match(/const providerResponseTimeout = (\d+);/)?.[1]);
  const googleTimeout = Number(google.match(/const googleAnswerTimeout = (\d+);/)?.[1]);

  assert.ok(backgroundTimeout > 0);
  assert.ok(googleTimeout > 0);
  assert.ok(googleTimeout < backgroundTimeout, 'Google should report a genuine timeout before the background safety timeout');
  assert.match(google, /waitForAnswer\(existingTurns, googleAnswerTimeout\)/);
});