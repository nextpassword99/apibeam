import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../src/pages/content/components/google/index.tsx', import.meta.url), 'utf8');
const flowStart = source.indexOf('const sendToChat = useCallback');
const flowEnd = source.indexOf('\n  }, []);', flowStart);
const flow = source.slice(flowStart, flowEnd);

test('refreshes the Google composer after image upload before typing and sending', () => {
  const attachIndex = flow.indexOf('await attachImages(images)');
  const refreshIndex = flow.indexOf('const activeComposer = await waitForComposer()', attachIndex);
  const uploadReadyIndex = flow.indexOf('await waitForImageUploads(activeComposer, images.length)', refreshIndex);
  const writeIndex = flow.indexOf('setComposerValue(activeComposer, text)', refreshIndex);
  const sendIndex = flow.indexOf('clickGoogleSendButton(activeComposer)', writeIndex);

  assert.ok(attachIndex >= 0, 'image attachments are processed');
  assert.ok(refreshIndex > attachIndex, 'composer is reacquired after Google processes image attachments');
  assert.ok(uploadReadyIndex > refreshIndex, 'all image previews and upload states are checked before typing');
  assert.ok(uploadReadyIndex < writeIndex, 'the prompt is not entered until image uploads are complete');
  assert.ok(writeIndex > refreshIndex, 'prompt is written into the live composer');
  assert.ok(sendIndex > writeIndex, 'the send control is resolved from the live composer');
});

test('clears stale composer content before attaching images', () => {
  const clearIndex = flow.indexOf('await clearComposer(composer)');
  const attachIndex = flow.indexOf('await attachImages(images)');

  assert.ok(clearIndex >= 0, 'the composer is cleared before each request');
  assert.ok(attachIndex > clearIndex, 'stale text and attachments are cleared before new images are added');
  assert.doesNotMatch(source, /setTimeout\(resolve,\s*800\)/, 'a fixed delay is not upload confirmation');
});

test('requires every preview loaded and upload indicators to stay clear', () => {
  assert.match(source, /loadedPreviews\.length === expectedImageCount/);
  assert.match(source, /getImagePreviews\(root\)\.length === expectedImageCount/);
  assert.match(source, /!hasActiveImageUpload\(root\)/);
  assert.match(source, /Date\.now\(\) - stableSince < imageUploadStableDuration/);
});

test('uses a text-only separate turn for the Google retry', () => {
  assert.match(flow, /const isRetry = content\.apibeamRetry === 'google-ai-mode-follow-up'/);
  assert.match(flow, /const images = isRetry \? \[\] : extractImageAttachments\(content\.body\)/);
});

test('returns a correlated error response when the Google flow fails', () => {
  assert.match(flow, /catch \(error\)[\s\S]*?type:\s*'question_answer'[\s\S]*?requestId/);
  assert.match(flow, /error:\s*\{\s*message:/);
});