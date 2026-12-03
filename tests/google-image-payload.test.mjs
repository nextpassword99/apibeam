import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/pages/content/components/google/imagePayload.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { extractImageAttachments } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('extracts multiple OpenAI-style image parts from one prompt', () => {
  const payload = {
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Compare these images.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,d29ybGQ=' } },
      ],
    }],
  };

  assert.deepEqual(extractImageAttachments(payload).map(({ mimeType, name }) => ({ mimeType, name })), [
    { mimeType: 'image/png', name: 'image-1.png' },
    { mimeType: 'image/jpeg', name: 'image-2.jpg' },
  ]);
});

test('enforces Google AI Mode image count limit across the full request', () => {
  const images = Array.from({ length: 11 }, (_, index) => ({
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${Buffer.from(`image-${index}`).toString('base64')}` },
  }));

  assert.throws(
    () => extractImageAttachments({ messages: [{ role: 'user', content: images }] }),
    /up to 10 images/i
  );
});