import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/pages/background/providerRequestTracker.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { ProviderRequestTracker } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('claims a request once and returns the completed result for duplicate delivery', () => {
  const tracker = new ProviderRequestTracker();
  const result = { choices: [{ message: { content: 'done' } }] };

  assert.deepEqual(tracker.claim('request-1'), { kind: 'new' });
  assert.deepEqual(tracker.claim('request-1'), { kind: 'in-flight' });
  assert.equal(tracker.complete('request-1', result), true);
  assert.deepEqual(tracker.claim('request-1'), { kind: 'completed', response: result });
  assert.equal(tracker.complete('request-1', { error: 'late duplicate' }), false);
});

test('expires completed request IDs and permits a later backend attempt', () => {
  let now = 0;
  const tracker = new ProviderRequestTracker(1000, 10, () => now);
  const response = { choices: [] };

  assert.deepEqual(tracker.claim('request-1'), { kind: 'new' });
  assert.equal(tracker.complete('request-1', response), true);
  assert.deepEqual(tracker.claim('request-1'), { kind: 'completed', response });

  now = 1000;
  assert.deepEqual(tracker.claim('request-1'), { kind: 'new' });
});

test('holds an error until response emission, then allows the backend to retry the same request ID', () => {
  const tracker = new ProviderRequestTracker();

  assert.deepEqual(tracker.claim('request-1'), { kind: 'new' });
  assert.equal(tracker.complete('request-1', { error: { message: 'provider timed out' } }), true);
  assert.deepEqual(tracker.claim('request-1'), {
    kind: 'completed',
    response: { error: { message: 'provider timed out' } },
  });
  tracker.release('request-1');
  assert.deepEqual(tracker.claim('request-1'), { kind: 'new' });
});