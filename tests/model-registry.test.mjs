import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/pages/background/modelRegistry.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const {
  buildClientResponsePayload,
  buildRegisterModelsPayload,
  getProviderForRequest,
  normalizeModelsResponse,
  providerModels,
} = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('registers one non-empty, unique model ID for each supported provider', () => {
  const registeredIds = Object.values(providerModels).flatMap((models) => models.map(({ id }) => id));
  assert.equal(registeredIds.length, new Set(registeredIds).size);

  for (const [provider, models] of Object.entries(providerModels)) {
    assert.ok(models.length > 0);
    assert.ok(models.every(({ id, name }) => id && name));
    assert.deepEqual(buildRegisterModelsPayload('room-123', provider), {
      roomId: 'room-123',
      provider,
      models,
    });
  }
});

test('routes by model ID and rejects an unknown model instead of using the default provider', () => {
  assert.equal(getProviderForRequest({ provider: 'google', model: 'gpt-4o' }, 'chatgpt'), 'chatgpt');
  assert.equal(getProviderForRequest({ model: 'google-ai-mode' }, 'chatgpt'), 'google');
  assert.equal(getProviderForRequest({ model: 'deepseek-chat' }, 'chatgpt'), 'deepseek');
  assert.equal(getProviderForRequest({ model: 'unregistered-model' }, 'zai'), null);
  assert.equal(getProviderForRequest({ provider: 'google', model: 42 }, 'chatgpt'), null);
  assert.equal(getProviderForRequest({ provider: 'google' }, 'chatgpt'), 'google');
});

test('preserves the requestId unchanged in the client response payload', () => {
  const requestId = 'request-abc-123';
  assert.deepEqual(buildClientResponsePayload('room-123', requestId, { choices: [] }), {
    roomId: 'room-123',
    requestId,
    message: { choices: [] },
  });
});

test('normalizes the OpenAI models list and drops malformed or duplicate entries', () => {
  assert.deepEqual(normalizeModelsResponse({
    object: 'list',
    data: [
      { id: 'google-ai-mode', owned_by: 'google' },
      { id: 'google-ai-mode', owned_by: 'google' },
      { id: '', owned_by: 'invalid' },
      null,
    ],
  }), [{ id: 'google-ai-mode', owned_by: 'google' }]);
});