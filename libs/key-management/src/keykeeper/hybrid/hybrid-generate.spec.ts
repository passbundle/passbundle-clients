// Keykeeper: making a new hybrid key pair when the KEM itself fails. In the web
// vault, noble once got the wrong @noble/hashes from the build (see
// noble-resolve.spec.ts), so every seed was refused and making an account
// tried new seeds forever, and the page stopped answering. A failing KEM is
// stood in for here; HybridKeyPair.generate gives up and says why.
import { HYBRID_GENERATE_ATTEMPTS, HybridKeyPair } from "./hybrid";

jest.mock("@noble/post-quantum/hybrid.js", () => ({
  __esModule: true,
  ml_kem1024_p384: {
    keygen: jest.fn(() => {
      throw new TypeError("abytes(...) is undefined");
    }),
  },
}));

type MockedKem = { ml_kem1024_p384: { keygen: jest.Mock } };
const kem = jest.requireMock("@noble/post-quantum/hybrid.js") as MockedKem;

describe("a new hybrid key pair, when the KEM fails", () => {
  it("is refused after a few new seeds, never tried forever", async () => {
    await expect(HybridKeyPair.generate()).rejects.toThrow(
      `No quantum-safe key pair could be made: the KEM refused ${HYBRID_GENERATE_ATTEMPTS} new seeds in a row.`,
    );
    const { keygen } = kem.ml_kem1024_p384;
    expect(keygen).toHaveBeenCalledTimes(HYBRID_GENERATE_ATTEMPTS);
    // Each try is a new seed from the OS.
    const seeds = keygen.mock.calls.map(([seed]: [Uint8Array]) => Array.from(seed).join(","));
    expect(new Set(seeds).size).toBe(HYBRID_GENERATE_ATTEMPTS);
  });
});
