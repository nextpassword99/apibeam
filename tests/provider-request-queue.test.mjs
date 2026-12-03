import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/pages/background/providerRequestQueue.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { KeyedRequestQueue } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('serializes requests per provider while allowing different providers to run concurrently', async () => {
  const queue = new KeyedRequestQueue();
  const started = [];
  let releaseFirstGoogle;
  const firstGoogle = queue.enqueue('google', async () => {
    started.push('google-1');
    await new Promise((resolve) => { releaseFirstGoogle = resolve; });
  });
  const secondGoogle = queue.enqueue('google', async () => started.push('google-2'));
  const claude = queue.enqueue('claude', async () => started.push('claude-1'));

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(started, ['google-1', 'claude-1']);

  releaseFirstGoogle();
  await Promise.all([firstGoogle, secondGoogle, claude]);
  assert.deepEqual(started, ['google-1', 'claude-1', 'google-2']);
});

test('continues a provider queue after a request rejects', async () => {
  const queue = new KeyedRequestQueue();
  const failed = queue.enqueue('google', async () => { throw new Error('failed request'); });
  const next = queue.enqueue('google', async () => 'completed');

  await assert.rejects(failed, /failed request/);
  assert.equal(await next, 'completed');
});