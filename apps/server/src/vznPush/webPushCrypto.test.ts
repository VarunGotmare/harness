// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no ECDH or AES-GCM decrypt.
import * as NodeCrypto from "node:crypto";
import { describe, expect, it } from "@effect/vitest";

import {
  encryptPushPayload,
  fromBase64Url,
  generateVapidKeys,
  vapidAuthorization,
} from "./webPushCrypto.ts";

describe("encryptPushPayload", () => {
  it("matches the RFC 8291 appendix A example", () => {
    const body = encryptPushPayload(
      Buffer.from("When I grow up, I want to be a watermelon"),
      {
        p256dh:
          "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
      {
        salt: fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw"),
        senderPrivateKey: fromBase64Url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      },
    );
    const header =
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    expect(body.subarray(0, 86).toString("base64url")).toBe(header);
    // The RFC's derived content key and nonce must open the record.
    const decipher = NodeCrypto.createDecipheriv(
      "aes-128-gcm",
      fromBase64Url("oIhVW04MRdy2XN9CiKLxTg"),
      fromBase64Url("4h_95klXJ5E_qnoN"),
    );
    decipher.setAuthTag(body.subarray(body.length - 16));
    const plain = Buffer.concat([
      decipher.update(body.subarray(86, body.length - 16)),
      decipher.final(),
    ]);
    expect(plain.toString()).toBe("When I grow up, I want to be a watermelon\u0002");
  });
});

describe("vapidAuthorization", () => {
  it("signs an ES256 token for the push service origin", () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys,
      subject: "mailto:vzn@localhost",
      nowSeconds: 1_000,
    });
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, head, claims, signature, k] = match!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(fromBase64Url(claims!).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_000 + 12 * 60 * 60,
      sub: "mailto:vzn@localhost",
    });
    const publicKey = NodeCrypto.createPublicKey({
      key: Buffer.concat([
        Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex"),
        fromBase64Url(keys.publicKey),
      ]),
      format: "der",
      type: "spki",
    });
    expect(
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        fromBase64Url(signature!),
      ),
    ).toBe(true);
  });
});
