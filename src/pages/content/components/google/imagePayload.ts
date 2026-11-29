export type ImageAttachment = {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
};

const imageKeys = new Set(['image', 'images', 'image_url']);
const supportedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const imageExtensions: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const decodeBase64 = (value: string): Uint8Array => {
  const normalized = value.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    throw new Error('The image data is not valid base64.');
  }

  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const getImageType = (mimeType: unknown): string => {
  const normalized = typeof mimeType === 'string' ? mimeType.toLowerCase().split(';')[0] : '';
  const resolved = normalized === 'image/jpg' ? 'image/jpeg' : normalized;
  if (!supportedImageTypes.has(resolved)) {
    throw new Error('Google AI Mode supports JPEG, PNG, WebP, and GIF images.');
  }
  return resolved;
};

const getFilename = (name: unknown, mimeType: string, index: number): string => {
  if (typeof name === 'string' && name.trim()) return name.trim();
  return `image-${index + 1}.${imageExtensions[mimeType]}`;
};

export const extractImageAttachments = (body: unknown): ImageAttachment[] => {
  const attachments: ImageAttachment[] = [];
  const seen = new Set<string>();

  const addImage = (value: unknown, index: number): void => {
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value)) {
        throw new Error('Remote image URLs are not supported; provide a data URL or base64 image instead.');
      }

      const dataUrl = value.match(/^data:(image\/[\w.+-]+);base64,([\s\S]*)$/i);
      if (dataUrl) {
        const mimeType = getImageType(dataUrl[1]);
        const bytes = decodeBase64(dataUrl[2]);
        const key = `${mimeType}:${dataUrl[2]}`;
        if (!seen.has(key)) {
          seen.add(key);
          attachments.push({
            name: getFilename(undefined, mimeType, index),
            mimeType,
            bytes,
          });
        }
        return;
      }

      const mimeType = 'image/png';
      const bytes = decodeBase64(value);
      const key = `${mimeType}:${value}`;
      if (!seen.has(key)) {
        seen.add(key);
        attachments.push({ name: getFilename(undefined, mimeType, index), mimeType, bytes });
      }
      return;
    }

    if (!isRecord(value)) return;

    if (typeof value.url === 'string') {
      addImage(value.url, index);
      return;
    }

    if (isRecord(value.source)) {
      addImage(value.source, index);
      return;
    }

    const data = typeof value.data === 'string'
      ? value.data
      : typeof value.base64 === 'string'
        ? value.base64
        : undefined;
    if (typeof data !== 'string') return;

    const dataUrl = data.match(/^data:(image\/[\w.+-]+);base64,([\s\S]*)$/i);
    const mimeType = getImageType(
      dataUrl?.[1] ?? value.mime_type ?? value.mimeType ?? value.media_type ?? value.type
    );
    const encodedData = dataUrl?.[2] ?? data;
    const bytes = decodeBase64(encodedData);
    const key = `${mimeType}:${encodedData}`;
    if (!seen.has(key)) {
      seen.add(key);
      attachments.push({
        name: getFilename(value.filename ?? value.name, mimeType, index),
        mimeType,
        bytes,
      });
    }
  };

  const addImageValues = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach((image, index) => addImage(image, index));
    } else {
      addImage(value, attachments.length);
    }
  };

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isRecord(value)) return;

    if (value.type === 'image_url' && 'image_url' in value) {
      addImage(value.image_url, attachments.length);
      return;
    }
    if (value.type === 'image' && 'source' in value) {
      addImage(value.source, attachments.length);
      return;
    }

    for (const [key, nestedValue] of Object.entries(value)) {
      if (imageKeys.has(key.toLowerCase())) {
        addImageValues(nestedValue);
      } else {
        visit(nestedValue);
      }
    }
  };

  visit(body);
  if (attachments.length > 10) {
    throw new Error('Google AI Mode accepts up to 10 images per message.');
  }
  return attachments;
};

export const sanitizeImagePayload = (value: unknown, imageContext = false): unknown => {
  if (Array.isArray(value)) {
    return imageContext ? value.map(() => '[image attached]') : value.map((item) => sanitizeImagePayload(item));
  }
  if (!isRecord(value)) return value;

  if (value.type === 'image_url' && 'image_url' in value) {
    const imageUrl = value.image_url;
    return {
      ...value,
      image_url: isRecord(imageUrl) ? { ...imageUrl, url: '[image attached]' } : '[image attached]',
    };
  }

  if (value.type === 'image' && isRecord(value.source)) {
    return { ...value, source: { ...value.source, data: '[image attached]' } };
  }

  const nestedImageContext = imageContext || value.type === 'image';
  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => {
      if (imageKeys.has(key.toLowerCase())) {
        return [key, Array.isArray(nestedValue)
          ? nestedValue.map(() => '[image attached]')
          : '[image attached]'];
      }
      if (nestedImageContext && key.toLowerCase() === 'data' && typeof nestedValue === 'string') {
        return [key, '[image attached]'];
      }
      return [key, sanitizeImagePayload(nestedValue, nestedImageContext)];
    })
  );
};