// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no ECDH, HKDF or AES-GCM.
import * as NodeCrypto from "node:crypto";

// Web Push message encryption (RFC 8291, aes128gcm) and VAPID (RFC 8292) with node:crypto,
// so the host can reach a phone's browser push service without a relay or extra dependency.

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url. Browsers take it as `applicationServerKey`. */
  readonly publicKey: string;
  /** The private scalar `d`, base64url. */
  readonly privateKey: string;
}

export interface PushSubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

const RECORD_SIZE = 4096;

const toBase64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
export const fromBase64Url = (value: string) => Buffer.from(value, "base64url");

export function generateVapidKeys(): VapidKeys {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: toBase64Url(ecdh.getPublicKey()),
    privateKey: toBase64Url(ecdh.getPrivateKey()),
  };
}

const hmac = (key: Uint8Array, data: Uint8Array) =>
  NodeCrypto.createHmac("sha256", key).update(data).digest();

const info = (label: string) => Buffer.concat([Buffer.from(label), Buffer.from([1])]);

export function encryptPushPayload(
  payload: Uint8Array,
  subscription: PushSubscriptionKeys,
  testing?: { readonly salt: Uint8Array; readonly senderPrivateKey: Uint8Array },
): Buffer {
  const receiverPublicKey = fromBase64Url(subscription.p256dh);
  const authSecret = fromBase64Url(subscription.auth);
  const sender = NodeCrypto.createECDH("prime256v1");
  if (testing) sender.setPrivateKey(testing.senderPrivateKey);
  else sender.generateKeys();
  const senderPublicKey = sender.getPublicKey();
  const sharedSecret = sender.computeSecret(receiverPublicKey);
  const salt = testing ? Buffer.from(testing.salt) : NodeCrypto.randomBytes(16);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    receiverPublicKey,
    senderPublicKey,
    Buffer.from([1]),
  ]);
  const ikm = hmac(hmac(authSecret, sharedSecret), keyInfo);
  const prk = hmac(salt, ikm);
  const contentKey = hmac(prk, info("Content-Encoding: aes128gcm\0")).subarray(0, 16);
  const nonce = hmac(prk, info("Content-Encoding: nonce\0")).subarray(0, 12);

  const cipher = NodeCrypto.createCipheriv("aes-128-gcm", contentKey, nonce);
  // 0x02 marks the last (and only) record.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(senderPublicKey.length, 20);
  return Buffer.concat([header, senderPublicKey, body]);
}

export function vapidAuthorization(input: {
  readonly endpoint: string;
  readonly keys: VapidKeys;
  readonly subject: string;
  readonly nowSeconds: number;
}): string {
  const publicKey = fromBase64Url(input.keys.publicKey);
  const privateKey = NodeCrypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: input.keys.privateKey,
      x: toBase64Url(publicKey.subarray(1, 33)),
      y: toBase64Url(publicKey.subarray(33, 65)),
    },
    format: "jwk",
  });
  const encode = (value: object) => toBase64Url(Buffer.from(JSON.stringify(value)));
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(input.endpoint).origin,
    exp: input.nowSeconds + 12 * 60 * 60,
    sub: input.subject,
  })}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(unsigned), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${input.keys.publicKey}`;
}
