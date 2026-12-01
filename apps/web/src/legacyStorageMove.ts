import { moveLegacyStorageKeys } from "@t3tools/shared/legacyStorageKeys";

// Imported first by main.tsx: stores read localStorage while their modules load.
try {
  moveLegacyStorageKeys(window.localStorage);
} catch {}
