import * as Schema from "effect/Schema";

/**
 * Web Push from the host to a phone that opened VZN in its browser and added it to the home
 * screen. The host keeps the subscriptions and its own VAPID keys, so no relay is involved.
 */
export const VznPushSubscription = Schema.Struct({
  endpoint: Schema.String.check(Schema.isMaxLength(2_000)),
  keys: Schema.Struct({
    p256dh: Schema.String.check(Schema.isMaxLength(200)),
    auth: Schema.String.check(Schema.isMaxLength(100)),
  }),
});
export type VznPushSubscription = typeof VznPushSubscription.Type;

export const VznPushDevice = Schema.Struct({
  endpoint: Schema.String,
  label: Schema.String,
  createdAt: Schema.String,
});
export type VznPushDevice = typeof VznPushDevice.Type;

export const VznPushStatus = Schema.Struct({
  publicKey: Schema.String,
  devices: Schema.Array(VznPushDevice),
});
export type VznPushStatus = typeof VznPushStatus.Type;

export const VznPushSubscribeInput = Schema.Struct({
  subscription: VznPushSubscription,
  label: Schema.String.check(Schema.isMaxLength(80)),
});
export type VznPushSubscribeInput = typeof VznPushSubscribeInput.Type;

export const VznPushEndpointInput = Schema.Struct({
  endpoint: Schema.String.check(Schema.isMaxLength(2_000)),
});
export type VznPushEndpointInput = typeof VznPushEndpointInput.Type;

/** What the service worker receives; `url` is a path on the host's web app. */
export const VznPushMessage = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  url: Schema.String,
  tag: Schema.String,
});
export type VznPushMessage = typeof VznPushMessage.Type;

export class VznPushError extends Schema.TaggedError<VznPushError>()("VznPushError", {
  message: Schema.String,
}) {}
