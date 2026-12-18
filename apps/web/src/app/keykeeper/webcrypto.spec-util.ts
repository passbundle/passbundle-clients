import { webcrypto } from "crypto";

/**
 * Keykeeper: the quantum-safe keys (libs/key-management/src/keykeeper/hybrid)
 * use WebCrypto's SHA-256, HMAC, and AES-GCM, which this project's jsdom
 * doesn't have. Gives the tests Node's, as libs/key-management's own test setup
 * does.
 */
export function useNodeWebCrypto() {
  beforeAll(() => {
    Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
  });
}
