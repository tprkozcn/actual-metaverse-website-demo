// Sifir bagimlilikli yerel WebCrypto Ed25519 + SHA-256 kimlik modulu (RFC 8032)

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_PAYLOAD_LEN = 15;
const CODE_TOTAL_LEN = 16;
const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex) {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error('Gecersiz hex verisi.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlToBytes(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Bytes(input) {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const buf = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(buf);
}

async function checksumChar(payload15) {
  const digest = await sha256Bytes(`actual-metaverse-checksum-v1:${payload15}`);
  return ALPHABET[digest[0] >> 3];
}

export function normalizeIdentityCode(raw) {
  return raw
    .toUpperCase()
    .replace(/[\s·.\-_]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function formatIdentityCode(canonical16) {
  return [
    canonical16.slice(0, 4),
    canonical16.slice(4, 8),
    canonical16.slice(8, 12),
    canonical16.slice(12, 16),
  ].join(' · ');
}

export async function generateIdentityCode() {
  const rand = new Uint8Array(CODE_PAYLOAD_LEN);
  crypto.getRandomValues(rand);
  let payload = '';
  for (let i = 0; i < CODE_PAYLOAD_LEN; i++) {
    payload += ALPHABET[rand[i] & 31];
  }
  return formatIdentityCode(payload + (await checksumChar(payload)));
}

export async function validateIdentityCode(raw) {
  const canonical = normalizeIdentityCode(raw);
  if (canonical.length !== CODE_TOTAL_LEN) return false;
  for (let i = 0; i < canonical.length; i++) {
    if (!ALPHABET.includes(canonical[i])) return false;
  }
  const payload = canonical.slice(0, CODE_PAYLOAD_LEN);
  return canonical[CODE_PAYLOAD_LEN] === (await checksumChar(payload));
}

export async function derivePlayerIdFromPublicKey(publicKeyHex) {
  const pubBytes = hexToBytes(publicKeyHex);
  if (pubBytes.length !== 32) {
    throw new Error('Gecersiz Ed25519 acik anahtari.');
  }
  const hash = await sha256Bytes(pubBytes);
  return `p_${bytesToHex(hash.slice(0, 8))}`;
}

export async function deriveKeypairFromCode(raw) {
  if (!(await validateIdentityCode(raw))) {
    throw new Error('Kimlik kodu gecersiz veya yazim hatasi iceriyor.');
  }
  const canonical = normalizeIdentityCode(raw);
  const seed32 = await sha256Bytes(`actual-metaverse-ed25519-v1:${canonical}`);
  const pkcs8 = new Uint8Array(48);
  pkcs8.set(PKCS8_ED25519_PREFIX, 0);
  pkcs8.set(seed32, 16);
  seed32.fill(0);

  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'Ed25519' },
    true,
    ['sign']
  );
  pkcs8.fill(0);

  const jwk = await crypto.subtle.exportKey('jwk', privateKey);
  if (!jwk.x) throw new Error('Ed25519 acik anahtari turetilemedi.');
  const publicKeyHex = bytesToHex(base64UrlToBytes(jwk.x));
  const playerId = await derivePlayerIdFromPublicKey(publicKeyHex);
  return { playerId, publicKeyHex, privateKey };
}

export async function signNonce(privateKey, nonceHex) {
  const sig = await crypto.subtle.sign('Ed25519', privateKey, hexToBytes(nonceHex));
  return bytesToHex(new Uint8Array(sig));
}
