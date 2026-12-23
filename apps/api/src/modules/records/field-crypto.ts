import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { getEnv } from '../../config/env';
import type { Database } from '../../database/database';

/**
 * Encryption at rest of Text (Encrypted) values: AES-256-GCM with the key in
 * ENCRYPTION_KEY (32 bytes, base64). Stored in records.data as
 *
 *   "enc:v1:<iv>:<auth tag>:<ciphertext>"   (each part base64url)
 *
 * The additional authenticated data binds a value to its tenant and field,
 * so a ciphertext copied into another field or tenant does not decrypt.
 * "v1" leaves room for key rotation later.
 */

const PREFIX = 'enc:v1:';
const IV_BYTES = 12;

export interface EncryptionScope {
  tenantId: string;
  fieldId: string;
}

let cachedKey: Buffer | undefined;
function key(): Buffer {
  cachedKey ??= Buffer.from(getEnv().ENCRYPTION_KEY, 'base64');
  return cachedKey;
}

const aad = (scope: EncryptionScope) => Buffer.from(`${scope.tenantId}:${scope.fieldId}`, 'utf8');

export function encryptFieldValue(plain: string, scope: EncryptionScope, k = key()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  cipher.setAAD(aad(scope));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${data.toString('base64url')}`;
}

export function isEncryptedValue(stored: unknown): stored is string {
  return typeof stored === 'string' && stored.startsWith(PREFIX);
}

/**
 * The clear text of a stored value; null when it cannot be decrypted (wrong
 * key, tampered, another field's value). Never throws.
 */
export function decryptFieldValue(
  stored: unknown,
  scope: EncryptionScope,
  k = key(),
): string | null {
  if (!isEncryptedValue(stored)) return null;
  const [iv, tag, data] = stored.slice(PREFIX.length).split(':');
  if (iv === undefined || tag === undefined || data === undefined) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'));
    decipher.setAAD(aad(scope));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * The longest decrypted value (characters) of an encrypted field among the
 * object's records, deleted ones included; 0 when there is none. Used when
 * the field's length shrinks (the stored ciphertext length says nothing).
 */
export async function longestEncryptedValue(
  trx: Transaction<Database>,
  scope: EncryptionScope,
  objectId: string,
  apiName: string,
): Promise<number> {
  const rows = await trx
    .selectFrom('records')
    .select(sql<string | null>`data ->> ${apiName}::text`.as('value'))
    .where('object_id', '=', objectId)
    .where(sql<boolean>`data ? ${apiName}::text`)
    .execute();
  let longest = 0;
  for (const row of rows) {
    const plain = decryptFieldValue(row.value, scope);
    if (plain !== null) longest = Math.max(longest, [...plain].length);
  }
  return longest;
}
