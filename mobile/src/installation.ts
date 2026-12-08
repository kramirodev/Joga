import * as SecureStore from 'expo-secure-store';

/**
 * Install id opaco da indicação: UUID aleatório gerado no primeiro uso e
 * persistido no Keychain/Keystore. Não é advertising id, IMEI, ID de hardware
 * nem contém PII; reinstalar o app pode gerar outro, como prevê o contrato.
 */
const INSTALLATION_KEY = 'joga.installation_id';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type CryptoApi = {
  randomUUID?: () => string;
  getRandomValues?: (values: Uint8Array) => Uint8Array;
};

let cached: string | null = null;
let pending: Promise<string> | null = null;

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** UUID v4: usa `crypto.randomUUID`/`getRandomValues` quando o runtime expõe. */
export function createInstallationId(): string {
  const cryptoApi = (globalThis as typeof globalThis & { crypto?: CryptoApi }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    const value = cryptoApi.randomUUID();
    if (UUID_PATTERN.test(value)) {
      return value.toLowerCase();
    }
  }

  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    // Hermes sem Web Crypto: ainda é aleatório local e sem PII. Este id é
    // atrito antiabuso, não identidade (contrato §4.2), e nunca decide sozinho.
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytesToUuid(bytes);
}

async function readStored(): Promise<string | null> {
  try {
    const stored = await SecureStore.getItemAsync(INSTALLATION_KEY);
    return stored && UUID_PATTERN.test(stored) ? stored.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function loadOrCreate(): Promise<string> {
  const stored = await readStored();
  if (stored) {
    cached = stored;
    return stored;
  }
  const created = createInstallationId();
  cached = created;
  try {
    await SecureStore.setItemAsync(INSTALLATION_KEY, created);
  } catch {
    // Sem Keychain/Keystore a sessão ainda usa o id em memória nesta execução.
  }
  return created;
}

/**
 * Lê o install id persistido ou cria um. Chamadas concorrentes compartilham a
 * mesma promessa para nunca gravar dois UUIDs na primeira abertura.
 */
export function getInstallationId(): Promise<string> {
  if (cached) {
    return Promise.resolve(cached);
  }
  if (!pending) {
    pending = loadOrCreate().finally(() => {
      pending = null;
    });
  }
  return pending;
}
