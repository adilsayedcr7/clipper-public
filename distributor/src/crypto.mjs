import crypto from 'node:crypto';
import { cfg } from './config.mjs';

const ALGORITHM = 'aes-256-gcm';

function getKey() {
  const rawKey = cfg.masterKey || 'default-fallback-key-32-chars-ok';
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

/**
 * Encrypt a plaintext string or object using AES-256-GCM.
 * Output format: "iv:authTag:ciphertext" (all base64)
 */
export function encrypt(data) {
  if (data == null) return null;
  const text = typeof data === 'object' ? JSON.stringify(data) : String(data);
  const iv = crypto.randomBytes(12);
  const key = getKey();
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  
  let encrypted = cipher.update(text, 'utf8', 'base64');
  encrypted += cipher.final('base64');
  const tag = cipher.getAuthTag();

  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted}`;
}

/**
 * Decrypt an AES-256-GCM ciphertext.
 * Returns parsed object if valid JSON, otherwise string.
 */
export function decrypt(payload) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted payload format');
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const key = getKey();

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  let decrypted = decipher.update(cipherB64, 'base64', 'utf8');
  decrypted += decipher.final('utf8');

  try {
    return JSON.parse(decrypted);
  } catch {
    return decrypted;
  }
}
