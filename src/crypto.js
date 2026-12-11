const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const ITERATIONS = 310_000;

export function base64(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 16_384));
  }
  return btoa(binary);
}

function unbase64(string) {
  return Uint8Array.from(atob(string), character => character.charCodeAt(0));
}

async function key(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS,
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function metadata(envelope) {
  return encoder.encode(JSON.stringify([envelope.format, envelope.version, envelope.publishedAt]));
}

export async function seal(snapshot, password, version) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const envelope = { format: 1, version, publishedAt: new Date().toISOString(), salt: base64(salt), iv: base64(iv) };
  const ciphertext = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: metadata(envelope),
  }, await key(password, salt), encoder.encode(JSON.stringify(snapshot)));
  envelope.ciphertext = base64(new Uint8Array(ciphertext));
  return envelope;
}

export async function unseal(envelope, password) {
  const iv = unbase64(envelope.iv);
  const salt = unbase64(envelope.salt);
  if (envelope.format !== 1 || iv.length !== 12 || salt.length !== 16) throw new Error('计划文件格式无效。');
  const bytes = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv, additionalData: metadata(envelope),
  }, await key(password, salt), unbase64(envelope.ciphertext));
  return JSON.parse(decoder.decode(bytes));
}
