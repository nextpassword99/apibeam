import { readFile } from 'node:fs/promises';
import path from 'node:path';

const providers = new Set(['chatgpt', 'claude', 'zai', 'deepseek', 'google']);
const defaultModels = {
  chatgpt: 'gpt-4o',
  claude: 'claude-3-5-sonnet-latest',
  zai: 'glm-4.5',
  deepseek: 'deepseek-chat',
  google: 'google-ai-mode',
};
const imageMimeTypes = new Map([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);

const usage = `ApiBeam provider integration test

Usage:
  npm run test:integration -- --base-url <room-api-url> [options]

Options:
  --base-url <url>    Room API URL copied from the extension settings
  --provider <name>   Provider route/default model: ${[...providers].join(', ')}
  --prompt <text>     Prompt to send; a unique verification marker is appended
  --image <path>      Attach a JPEG, PNG, WebP, or GIF image (repeat up to 10 times; Google only)
  --model <id>        Registered model ID (default: ID for --provider, or gpt-4o)
  --timeout <seconds> Response timeout (default: 180)
  --help              Show this help

The model ID selects the provider route. The extension must be connected and
signed in to the account for that provider; --provider only chooses a default ID.
`;

const parseArgs = (args) => {
  const options = {};
  const valueOptions = new Set(['--base-url', '--provider', '--prompt', '--image', '--model', '--timeout']);

  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (option === '--help') {
      options.help = true;
      continue;
    }
    if (!valueOptions.has(option)) throw new Error(`Unknown option: ${option}\n\n${usage}`);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`Expected a value after ${option}.`);
    const key = option.slice(2);
    if (key === 'image') {
      options.image = [...(options.image ?? []), value];
    } else {
      options[key] = value;
    }
    index += 1;
  }

  return options;
};

const readEnvFile = async () => {
  let contents;
  try {
    contents = await readFile(path.resolve(process.cwd(), '.env'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }

  return Object.fromEntries(contents.replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) return [];

    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    return [[match[1], value]];
  }));
};

const getConfiguredOptions = (envFile) => {
  const getValue = (name) => process.env[name] ?? envFile[name];
  return {
    'base-url': getValue('APIBEAM_TEST_BASE_URL'),
    provider: getValue('APIBEAM_TEST_PROVIDER'),
    prompt: getValue('APIBEAM_TEST_PROMPT'),
    image: getValue('APIBEAM_TEST_IMAGE'),
    model: getValue('APIBEAM_TEST_MODEL'),
    timeout: getValue('APIBEAM_TEST_TIMEOUT'),
  };
};

const getEndpoint = (baseUrl) => {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('--base-url must be a valid absolute URL copied from the extension settings.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('--base-url must use HTTP or HTTPS.');
  }

  if (!url.pathname.replace(/\/+$/, '').endsWith('/chat/completions')) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  }
  return url;
};

const extractAssistantText = (response) => {
  const content = response?.choices?.[0]?.message?.content ?? response?.choices?.[0]?.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === 'string' ? part : part?.text ?? '')
      .filter(Boolean)
      .join('\n');
  }
  return '';
};

const run = async () => {
  const options = {
    ...getConfiguredOptions(await readEnvFile()),
    ...parseArgs(process.argv.slice(2)),
  };
  if (options.help) {
    console.log(usage);
    return;
  }
  if (!options['base-url']) throw new Error(`Missing required --base-url.\n\n${usage}`);
  const provider = options.provider?.toLowerCase() ?? 'chatgpt';
  if (options.provider && !providers.has(provider)) {
    throw new Error(`Unsupported --provider: ${options.provider}. Choose one of ${[...providers].join(', ')}.`);
  }

  const timeoutSeconds = Number(options.timeout ?? 180);
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 900) {
    throw new Error('--timeout must be a whole number between 1 and 900 seconds.');
  }

  const imagePaths = Array.isArray(options.image) ? options.image : options.image ? [options.image] : [];
  if (imagePaths.length > 10) throw new Error('Google AI Mode accepts up to 10 images per request.');
  const images = [];
  if (imagePaths.length) {
    if (provider !== 'google') {
      throw new Error('ApiBeam currently supports image attachments only with --provider google.');
    }
    for (const imagePath of imagePaths) {
      const mimeType = imageMimeTypes.get(path.extname(imagePath).toLowerCase());
      if (!mimeType) throw new Error('Images must have a .jpg, .jpeg, .png, .webp, or .gif extension.');
      images.push({ path: imagePath, mimeType, bytes: await readFile(imagePath) });
    }
  }

  const endpoint = getEndpoint(options['base-url']);
  const marker = `APIBEAM_TEST_${Date.now().toString(36).toUpperCase()}`;
  const prompt = options.prompt ?? (images.length
    ? 'Describe the uploaded images in one short sentence.'
    : 'Reply with a short greeting.');
  const text = `${prompt}\n\nThis is an ApiBeam integration test. Include this exact marker in your answer: ${marker}.`;
  const content = images.length
    ? [
        { type: 'text', text },
        ...images.map((image) => ({
          type: 'image_url',
          image_url: { url: `data:${image.mimeType};base64,${image.bytes.toString('base64')}` },
        })),
      ]
    : text;
  const request = {
    model: options.model ?? defaultModels[provider],
    messages: [{ role: 'user', content }],
    stream: false,
  };

  console.log(`Sending ApiBeam integration request to ${endpoint.origin}${endpoint.pathname}`);
  console.log(`Provider route: ${provider} (model ID: ${request.model})`);
  console.log(`Image attachments: ${images.length ? images.map(({ path: imagePath, mimeType }) => `${path.basename(imagePath)} (${mimeType})`).join(', ') : 'none'}`);
  console.log(`Verification marker: ${marker}`);

  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer not-needed',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutSeconds * 1000),
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw new Error(`No response within ${timeoutSeconds} seconds. Check the provider tab, login, and backend connection.`);
    }
    throw new Error(`Could not reach the ApiBeam backend: ${error.message}`);
  }

  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const responseText = await response.text();
  let responseBody;
  try {
    responseBody = JSON.parse(responseText);
  } catch {
    responseBody = undefined;
  }

  console.log(`HTTP status: ${response.status} ${response.statusText} (${elapsedSeconds}s)`);
  if (!response.ok) {
    throw new Error(`ApiBeam returned HTTP ${response.status}: ${responseText.slice(0, 1500)}`);
  }
  if (!responseBody || typeof responseBody !== 'object') {
    throw new Error(`ApiBeam returned a non-JSON response: ${responseText.slice(0, 1500)}`);
  }

  const assistantText = extractAssistantText(responseBody);
  console.log('\nAssistant response:\n');
  console.log(assistantText || JSON.stringify(responseBody, null, 2));

  if (!assistantText.trim()) {
    throw new Error('The response was JSON, but it did not contain choices[0].message.content text.');
  }

  const markerFound = assistantText.includes(marker);
  console.log(`\nPrompt marker: ${markerFound ? 'PASS' : 'NOT FOUND'}`);
  if (image) {
    console.log('Image check: inspect the response above to confirm it describes the attached image.');
  }
  if (!markerFound) {
    throw new Error('The model returned text but omitted the verification marker. Review the response and provider behavior.');
  }

  console.log('\nIntegration test passed: HTTP response, assistant text, and unique marker verified.');
};

run().catch((error) => {
  console.error(`\nIntegration test failed: ${error.message}`);
  process.exitCode = 1;
});