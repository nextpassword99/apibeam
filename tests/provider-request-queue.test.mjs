import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/pages/background/providerRequestQueue.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { KeyedRequestQueue } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('serializes requests per model while allowing different models to run concurrently', async () => {
  const queue = new KeyedRequestQueue();
  const started = [];
  let releaseFirstGoogle;
  const firstModel = queue.enqueue('google-ai-mode', async () => {
    started.push('google-1');
    await new Promise((resolve) => { releaseFirstGoogle = resolve; });
  });
  const secondSameModel = queue.enqueue('google-ai-mode', async () => started.push('google-2'));
  const otherModel = queue.enqueue('gpt-4o', async () => started.push('chatgpt-1'));

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(started, ['google-1', 'chatgpt-1']);

  releaseFirstGoogle();
  await Promise.all([firstModel, secondSameModel, otherModel]);
  assert.deepEqual(started, ['google-1', 'chatgpt-1', 'google-2']);
});

test('continues a model queue after a request rejects', async () => {
  const queue = new KeyedRequestQueue();
  const failed = queue.enqueue('google-ai-mode', async () => { throw new Error('failed request'); });
  const next = queue.enqueue('google-ai-mode', async () => 'completed');

  await assert.rejects(failed, /failed request/);
  assert.equal(await next, 'completed');
});