/**
 * Chunking UTF-8 para o SecureStore. O Android documenta limite de ~2048 bytes
 * por item; dividimos o JSON em partes menores e gravamos o manifesto por
 * último. Cada gravação usa um `stamp` novo e o manifesto aponta para ele:
 * uma leitura concorrente nunca mistura partes de duas versões, e uma gravação
 * interrompida não vira leitura válida.
 *
 * Funções puras: testadas por `node --test` sem importar Expo.
 */

export const CACHE_KEY_PREFIX = 'joga.cache.v1.';
export const DEFAULT_CHUNK_BYTES = 1800;
export const MAX_PERSIST_BYTES = 32 * 1024;

/** Bytes UTF-8 de uma string, sem depender de TextEncoder no Hermes. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint <= 0x7f) {
      bytes += 1;
    } else if (codePoint <= 0x7ff) {
      bytes += 2;
    } else if (codePoint <= 0xffff) {
      bytes += 3;
    } else {
      bytes += 4;
    }
  }
  return bytes;
}

/** Divide sem quebrar surrogate pairs nem passar do limite em bytes. */
export function splitUtf8(text: string, maxBytes = DEFAULT_CHUNK_BYTES): string[] {
  if (maxBytes <= 0) {
    throw new Error('maxBytes deve ser positivo');
  }
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of text) {
    const charBytes = utf8ByteLength(char);
    if (currentBytes + charBytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += charBytes;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export type ChunkedWrite = {
  metaKey: string;
  meta: string;
  chunks: { key: string; value: string }[];
};

export type ChunkMeta = {
  version: 1;
  stamp: string;
  chunks: number;
  bytes: number;
};

export function metaKey(fullKey: string): string {
  return `${fullKey}.meta`;
}

export function chunkKey(fullKey: string, stamp: string, index: number): string {
  return `${fullKey}.${stamp}.${index}`;
}

/** Prepara as partes; o chamador grava os chunks antes do manifesto. */
export function encodeChunked(
  fullKey: string,
  raw: string,
  stamp: string,
  maxBytes = DEFAULT_CHUNK_BYTES,
): ChunkedWrite {
  const parts = splitUtf8(raw, maxBytes);
  const meta: ChunkMeta = {
    version: 1,
    stamp,
    chunks: parts.length,
    bytes: utf8ByteLength(raw),
  };
  return {
    metaKey: metaKey(fullKey),
    meta: JSON.stringify(meta),
    chunks: parts.map((value, index) => ({ key: chunkKey(fullKey, stamp, index), value })),
  };
}

export function parseChunkMeta(raw: string | null | undefined): ChunkMeta | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ChunkMeta> | null;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.stamp !== 'string' ||
      parsed.stamp.length === 0 ||
      typeof parsed.chunks !== 'number' ||
      parsed.chunks < 1 ||
      !Number.isInteger(parsed.chunks)
    ) {
      return null;
    }
    return {
      version: 1,
      stamp: parsed.stamp,
      chunks: parsed.chunks,
      bytes: typeof parsed.bytes === 'number' ? parsed.bytes : 0,
    };
  } catch {
    return null;
  }
}
