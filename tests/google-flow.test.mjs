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
  const writeIndex = flow.indexOf('setComposerValue(activeComposer, text)', refreshIndex);
  const sendIndex = flow.indexOf('clickGoogleSendButton(activeComposer)', writeIndex);

  assert.ok(attachIndex >= 0, 'image attachments are processed');
  assert.ok(refreshIndex > attachIndex, 'composer is reacquired after Google processes image attachments');
  assert.ok(writeIndex > refreshIndex, 'prompt is written into the live composer');
  assert.ok(sendIndex > writeIndex, 'the send control is resolved from the live composer');
});

test('returns a correlated error response when the Google flow fails', () => {
  assert.match(flow, /catch \(error\)[\s\S]*?type:\s*'question_answer'[\s\S]*?requestId/);
  assert.match(flow, /error:\s*\{\s*message:/);
});