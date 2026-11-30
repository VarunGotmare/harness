import { ORCHESTRATION_PROTOCOL_HEADER } from "@t3tools/contracts";
import { DESKTOP_APP_SCHEMES } from "@t3tools/shared/desktopAppScheme";

export const browserApiCorsAllowedMethods = ["GET", "POST", "OPTIONS"] as const;
export const browserApiCorsAllowedHeaders = [
  "authorization",
  "b3",
  "traceparent",
  "content-type",
  "dpop",
  ORCHESTRATION_PROTOCOL_HEADER,
] as const;

/** Renderer origins of the release (`t3code`), dev (`t3code-dev`) and local test (`vzn-test`) apps. */
export const DESKTOP_RENDERER_ORIGINS: ReadonlyArray<string> = DESKTOP_APP_SCHEMES.map(
  (scheme) => `${scheme}://app`,
);

/** MCP refuses every browser Origin with 403, so the browser CORS layer must not answer for it. */
export const MCP_HTTP_PATH = "/mcp";
