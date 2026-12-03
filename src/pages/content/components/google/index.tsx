import { useCallback } from 'react';
import { useMessageHandler } from '../../shared/useMessageHandler';
import { extractImageAttachments, sanitizeImagePayload } from './imagePayload';
import { clickGoogleSendButton } from './send';

type AskQuestion = { route: string; body: object };

const waitForElement = (selector: string, timeout = 10000): Promise<Element | null> =>
  new Promise((resolve) => {
    const existing = document.querySelector(selector);
    if (existing) return resolve(existing);

    const observer = new MutationObserver(() => {
      const found = document.querySelector(selector);
      if (found) {
        observer.disconnect();
        resolve(found);
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, timeout);
  });

const findComposer = (): HTMLTextAreaElement | null =>
  (document.querySelector(
    'textarea[aria-label*="Haz una pregunta" i], textarea[aria-label*="Ask anything" i], textarea[placeholder*="Haz una pregunta" i], textarea[placeholder*="Ask anything" i], textarea[maxlength="8192"]'
  ) as HTMLTextAreaElement | null);

const waitForComposer = async (): Promise<HTMLTextAreaElement | null> => {
  const selector = 'textarea[aria-label*="Haz una pregunta" i], textarea[aria-label*="Ask anything" i], textarea[placeholder*="Haz una pregunta" i], textarea[placeholder*="Ask anything" i], textarea[maxlength="8192"]';
  await waitForElement(selector);
  return findComposer();
};

const getFileInput = (): HTMLInputElement | null => {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  return inputs.find((input) => !input.accept || /image/i.test(input.accept)) ?? inputs[0] ?? null;
};

const clickUploadMenu = async (): Promise<HTMLInputElement | null> => {
  let input = getFileInput();
  if (input) return input;

  const addFilesButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]'))
    .find((button) => /agrega archivos|add files|attach files/i.test(button.getAttribute('aria-label') ?? ''));
  addFilesButton?.click();

  input = await waitForElement('input[type="file"]', 1000) as HTMLInputElement | null;
  if (input) return input;

  const uploadAction = Array.from(document.querySelectorAll<HTMLElement>(
    '[role="menuitem"], [role="button"], button'
  )).find((element) => /subir (un )?(archivo|imagen|imágenes)|upload (a )?(file|image)|add images/i.test(
    `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`
  ));
  uploadAction?.click();

  return await waitForElement('input[type="file"]', 3000) as HTMLInputElement | null;
};

const attachImages = async (images: ReturnType<typeof extractImageAttachments>): Promise<void> => {
  if (!images.length) return;

  const input = await clickUploadMenu();
  if (!input) throw new Error('Could not find Google AI Mode image upload control.');

  const transfer = new DataTransfer();
  images.forEach(({ name, mimeType, bytes }) => {
    transfer.items.add(new File([bytes], name, { type: mimeType }));
  });
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));

  await new Promise((resolve) => window.setTimeout(resolve, 800));
};

const readAnswerText = (turn: Element): string => {
  const main = turn.querySelector('[data-container-id="main-col"]') as HTMLElement | null;
  if (!main) return '';

  const paragraphs = Array.from(main.querySelectorAll<HTMLElement>('.n6owBd'))
    .map((element) => element.innerText.trim())
    .filter(Boolean);
  return (paragraphs.length ? paragraphs.join('\n\n') : main.innerText).trim();
};

const parseAnswer = (text: string): unknown => {
  const cleaned = text.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } catch {
      // Return the visible answer in a compatible shape if it is not valid JSON.
    }
  }

  return {
    id: `chatcmpl-${Math.random().toString(36).slice(2, 15)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'google-ai-mode',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  };
};

const googleAnswerTimeout = 270000;

const waitForAnswer = (existingTurns: Set<Element>, timeout = googleAnswerTimeout): Promise<string> =>
  new Promise((resolve, reject) => {
    let quietTimer: number | undefined;
    const timeoutTimer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out waiting for Google AI Mode to finish its response.'));
    }, timeout);

    const check = () => {
      const turns = Array.from(document.querySelectorAll('[data-scope-id="turn"]'));
      const answer = turns
        .filter((turn) => !existingTurns.has(turn))
        .map(readAnswerText)
        .filter(Boolean)
        .at(-1);
      if (!answer) return;

      if (quietTimer !== undefined) window.clearTimeout(quietTimer);
      quietTimer = window.setTimeout(() => {
        observer.disconnect();
        window.clearTimeout(timeoutTimer);
        resolve(answer);
      }, 1500);
    };

    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    check();
  });

const setComposerValue = (composer: HTMLTextAreaElement, value: string): void => {
  composer.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  if (setter) setter.call(composer, value);
  else composer.value = value;
  composer.dispatchEvent(new Event('input', { bubbles: true }));
  composer.dispatchEvent(new Event('change', { bubbles: true }));
};

export const Google = () => {
  const sendToChat = useCallback(async (content: AskQuestion, prompt: string, _useTemporaryChat?: boolean, requestId?: unknown) => {
    try {
      const images = extractImageAttachments(content.body);
      const composer = await waitForComposer();
      if (!composer) throw new Error('Could not find the Google AI Mode question box. Open google.com/ai and try again.');

      await attachImages(images);
      const activeComposer = await waitForComposer();
      if (!activeComposer) throw new Error('Could not find the Google AI Mode question box after attaching images.');

      const payload = JSON.stringify(sanitizeImagePayload(content.body));
      const text = `${prompt ? `${prompt}\n` : ''}Route: ${content.route}\nPayload: ${payload}`;
      const existingTurns = new Set(document.querySelectorAll('[data-scope-id="turn"]'));
      setComposerValue(activeComposer, text);

      const clicked = await clickGoogleSendButton(activeComposer);
      if (!clicked) {
        throw new Error('Google AI Mode send button did not become enabled within 30 seconds.');
      }

      const answer = waitForAnswer(existingTurns, googleAnswerTimeout);
      chrome.runtime.sendMessage({
        type: 'question_answer',
        content: parseAnswer(await answer),
        requestId,
      });
    } catch (error) {
      console.error('[ApiBeam Google AI Mode] Request failed:', error);
      if (requestId !== undefined) {
        chrome.runtime.sendMessage({
          type: 'question_answer',
          content: { error: { message: error instanceof Error ? error.message : String(error) } },
          requestId,
        });
      }
    }
  }, []);

  useMessageHandler(sendToChat);

  return <div />;
};