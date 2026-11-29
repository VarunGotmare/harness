// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no ECDH.
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as VznPush from "./VznPush.ts";

const phone = () => {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: "https://push.example.test/send/abc",
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: NodeCrypto.randomBytes(16).toString("base64url"),
    },
  };
};

const layerWith = (status: number, requests: Array<HttpClientRequest.HttpClientRequest>) => {
  const secrets = new Map<string, Uint8Array>();
  return VznPush.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ServerSecretStore.ServerSecretStore)({
          get: (name) => Effect.sync(() => Option.fromNullishOr(secrets.get(name))),
          set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({}),
        Layer.mock(ThreadManagement.ThreadManagementService)({}),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              requests.push(request);
              return HttpClientResponse.fromWeb(request, new Response(null, { status }));
            }),
          ),
        ),
      ),
    ),
  );
};

it.effect("sends an encrypted, VAPID-signed push to a subscribed phone", () => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  return Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    const status = yield* push.subscribe({ subscription, label: "iPhone" });
    assert.strictEqual(status.devices.length, 1);
    yield* push.test(subscription.endpoint);
    const [request] = requests;
    assert.strictEqual(request?.method, "POST");
    assert.strictEqual(request?.url, subscription.endpoint);
    assert.strictEqual(request?.headers["content-encoding"], "aes128gcm");
    assert.match(request?.headers.authorization ?? "", /^vapid t=.+, k=.+$/);
    assert.strictEqual(request?.body._tag, "Uint8Array");
  }).pipe(Effect.provide(layerWith(201, requests)));
});

it.effect("forgets a phone whose subscription is gone", () =>
  Effect.gen(function* () {
    const push = yield* VznPush.VznPush;
    const subscription = phone();
    yield* push.subscribe({ subscription, label: "iPhone" });
    const result = yield* Effect.flip(push.test(subscription.endpoint));
    assert.strictEqual(result.message, "This phone is no longer subscribed.");
    assert.strictEqual((yield* push.status).devices.length, 0);
  }).pipe(Effect.provide(layerWith(410, []))),
);
