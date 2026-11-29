const sendButtonSelector = [
  'button[type="submit"]',
  'button[aria-label*="Enviar" i]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="submit" i]',
  'button[title*="Enviar" i]',
  'button[title*="Send" i]',
  'button[data-testid*="send" i]',
  '[role="button"][aria-label*="Enviar" i]',
  '[role="button"][aria-label*="Send" i]',
  '[role="button"][aria-label*="submit" i]',
].join(",");

const inputPlateSendButtonSelector =
  'button[data-xid="input-plate-send-button"]';
const sendButtonTimeout = 30000;
const sendButtonPollInterval = 50;

const isEnabled = (element: HTMLElement): boolean =>
  !element.hasAttribute("disabled") &&
  element.getAttribute("aria-disabled") !== "true" &&
  !("disabled" in element && (element as HTMLButtonElement).disabled);

const findSendButton = (composer: HTMLTextAreaElement): HTMLElement | null => {
  const shell = composer.closest(".esoFne");
  const form = composer.closest("form");
  const textareaContainer = composer.closest(".Txyg0d");
  const parentShell = textareaContainer?.parentElement?.parentElement;
  const scopes: ParentNode[] = [document];
  for (const scope of [shell, form, parentShell]) {
    if (scope && !scopes.includes(scope)) scopes.unshift(scope);
  }

  for (const scope of scopes) {
    const inputPlateButton = scope.querySelectorAll<HTMLElement>(
      inputPlateSendButtonSelector,
    )[0];
    if (inputPlateButton)
      return isEnabled(inputPlateButton) ? inputPlateButton : null;
  }

  for (const scope of scopes) {
    const button = Array.from(
      scope.querySelectorAll<HTMLElement>(sendButtonSelector),
    ).find(isEnabled);
    if (button) return button;
  }
  return null;
};

export const clickGoogleSendButton = async (
  composer: HTMLTextAreaElement,
  timeout = sendButtonTimeout,
): Promise<boolean> => {
  const deadline = Date.now() + timeout;
  do {
    const button = findSendButton(composer);
    if (button) {
      button.click();
      return true;
    }
    if (Date.now() >= deadline) break;
    await new Promise((resolve) =>
      window.setTimeout(resolve, sendButtonPollInterval),
    );
  } while (true);

  return false;
};
