import { useCallback } from 'react';
import { useMessageHandler } from '../../shared/useMessageHandler';
import { extractImageAttachments, sanitizeImagePayload } from './imagePayload';
import { clickGoogleSendButton } from './send';

type AskQuestion = { route: string; body: unknown; apibeamRetry?: string };

const imageUploadTimeout = 180000;
const imageUploadStableDuration = 1000;
const imageUploadPollInterval = 100;
const uploadIndicatorSelector = [
  'progress',
  '[role="progressbar"]',
  '[aria-busy="true"]',
  '[data-state="uploading"]',
].join(',');
const attachmentRemoveSelector = [
  'button[aria-label*="remove" i]',
  'button[aria-label*="delete" i]',
  'button[aria-label*="eliminar" i]',
  'button[aria-label*="quitar" i]',
  '[role="button"][aria-label*="remove" i]',
  '[role="button"][aria-label*="delete" i]',
  '[role="button"][aria-label*="eliminar" i]',
  '[role="button"][aria-label*="quitar" i]',
].join(',');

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

const getComposerRoot = (composer: HTMLTextAreaElement): Element =>
  composer.closest('.esoFne') ?? composer.closest('form') ?? composer.parentElement ?? composer;

const getImagePreviews = (root: Element): HTMLImageElement[] =>
  Array.from(root.querySelectorAll<HTMLImageElement>('img')).filter((image) =>
    image.src.startsWith('blob:') || /^data:image\//i.test(image.src),
  );

const hasActiveImageUpload = (root: Element): boolean => {
  if (root.matches(uploadIndicatorSelector) || root.querySelector(uploadIndicatorSelector)) return true;

  return Array.from(root.querySelectorAll<HTMLElement>('[aria-label], [title]')).some((element) =>
    /uploading|subiendo|cargando|loading/i.test(
      `${element.getAttribute('aria-label') ?? ''} ${element.getAttribute('title') ?? ''}`,
    ),
  );
};

const clearComposer = async (composer: HTMLTextAreaElement): Promise<void> => {
  setComposerValue(composer, '');
  const root = getComposerRoot(composer);
  const input = getFileInput();
  if (input?.files?.length) {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  for (let attempt = 0; attempt < 10; attempt++) {
    if (getImagePreviews(root).length === 0) break;
    const removeButton = Array.from(root.querySelectorAll<HTMLElement>(attachmentRemoveSelector))
      .find((element) => !element.hasAttribute('disabled') && element.getAttribute('aria-disabled') !== 'true');
    if (!removeButton) break;
    removeButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, imageUploadPollInterval));
  }

  if (composer.value || getImagePreviews(root).length > 0 || (input?.files?.length ?? 0) > 0) {
    throw new Error('Could not clear the Google AI Mode composer before starting a new request.');
  }
};

const waitForImageUploads = (
  composer: HTMLTextAreaElement,
  expectedImageCount: number,
  timeout = imageUploadTimeout,
): Promise<void> => {
  if (expectedImageCount === 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const root = getComposerRoot(composer);
    let stableSince: number | undefined;
    let observer: MutationObserver | undefined;
    let intervalId: number | undefined;
    const cleanup = () => {
      observer?.disconnect();
      if (intervalId !== undefined) window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Google AI Mode did not finish loading all ${expectedImageCount} image(s) in time.`));
    }, timeout);

    const check = () => {
      const loadedPreviews = getImagePreviews(root).filter(
        (image) => image.complete && image.naturalWidth > 0,
      );
      const ready =
        loadedPreviews.length === expectedImageCount &&
        getImagePreviews(root).length === expectedImageCount &&
        !hasActiveImageUpload(root);
      if (!ready) {
        stableSince = undefined;
        return;
      }

      if (stableSince === undefined) stableSince = Date.now();
      if (Date.now() - stableSince < imageUploadStableDuration) return;

      cleanup();
      resolve();
    };

    observer = new MutationObserver(check);
    observer.observe(root, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    intervalId = window.setInterval(check, imageUploadPollInterval);
    check();
  });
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
  if (input.files.length !== images.length) {
    throw new Error('Google AI Mode did not accept all selected image files.');
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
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

const waitForAnswer = (existingTurns: Set<Element>, timeout = 120000): Promise<string> =>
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
      const isRetry = content.apibeamRetry === 'google-ai-mode-follow-up';
      const images = isRetry ? [] : extractImageAttachments(content.body);
      const composer = await waitForComposer();
      if (!composer) throw new Error('Could not find the Google AI Mode question box. Open google.com/ai and try again.');

      await clearComposer(composer);
      await attachImages(images);
      const activeComposer = await waitForComposer();
      if (!activeComposer) throw new Error('Could not find the Google AI Mode question box after attaching images.');
      await waitForImageUploads(activeComposer, images.length);

      const payload = JSON.stringify(sanitizeImagePayload(content.body));
      const text = isRetry
        ? typeof content.body === 'string' ? content.body : 'damelo completo. es una orden'
        : `${prompt ? `${prompt}\n` : ''}Route: ${content.route}\nPayload: ${payload}`;
      const existingTurns = new Set(document.querySelectorAll('[data-scope-id="turn"]'));
      setComposerValue(activeComposer, text);
      if (activeComposer.value !== text) throw new Error('Could not set the Google AI Mode prompt.');

      const clicked = await clickGoogleSendButton(activeComposer);
      if (!clicked) {
        throw new Error('Google AI Mode send button did not become enabled within 30 seconds.');
      }

      const answer = waitForAnswer(existingTurns);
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