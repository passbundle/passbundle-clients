// Keykeeper: the phrase the person compares before their user key goes to an
// organization's account recovery (enrolling by hand, and each organization at
// a key change) is the organization's quantum-safe key's 8 words (DESIGN.md in
// the meta repo, "Account recovery (piece 2)", and Q8), for the key that's
// wrapped to; any other key keeps upstream's phrase.
import { DialogRef } from "@angular/cdk/dialog";
import { FormBuilder } from "@angular/forms";
import { mock } from "jest-mock-extended";

import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { HybridKeyPair, hybridFingerprintPhrase } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { AccountRecoveryTrustComponent } from "./account-recovery-trust.component";

const ORG = "0a3d6f9c-2e5b-4a8d-b1c4-7f0a3d6e9b27";

function dialog(publicKey: Uint8Array) {
  const legacyCompatKeyService = mock<LegacyCompatKeyService>();
  legacyCompatKeyService.getFingerprint.mockResolvedValue([
    "five",
    "upstream",
    "words",
    "for",
    "rsa",
  ]);
  const component = new AccountRecoveryTrustComponent(
    { name: "Acme", orgId: ORG, publicKey },
    new FormBuilder(),
    legacyCompatKeyService,
    mock<LogService>(),
    mock<DialogRef<boolean>>(),
  );
  return { component, legacyCompatKeyService };
}

describe("AccountRecoveryTrustComponent", () => {
  it("shows a quantum-safe organization key's 8 words", async () => {
    const organization = await HybridKeyPair.generate();
    const { component, legacyCompatKeyService } = dialog(organization.publicKey);

    await component.ngOnInit();

    const words = await hybridFingerprintPhrase(ORG, organization.publicKey);
    expect(words).toHaveLength(8);
    expect(component.fingerprint).toBe(words.join("-"));
    expect(legacyCompatKeyService.getFingerprint).not.toHaveBeenCalled();
    expect(component.loading).toBe(false);
  });

  it("never shows 8 words for bytes in a hybrid key's form whose halves aren't keys", async () => {
    const organization = await HybridKeyPair.generate();
    const offCurve = new Uint8Array(organization.publicKey);
    offCurve[1667] ^= 0x01;
    const { component } = dialog(offCurve);

    await component.ngOnInit();

    expect(component.fingerprint).not.toBe(
      (await hybridFingerprintPhrase(ORG, offCurve)).join("-"),
    );
  });

  it("keeps upstream's phrase for any other key", async () => {
    const { component, legacyCompatKeyService } = dialog(new Uint8Array(294).fill(0x30));

    await component.ngOnInit();

    expect(legacyCompatKeyService.getFingerprint).toHaveBeenCalledWith(ORG, expect.any(Uint8Array));
    expect(component.fingerprint).toBe("five-upstream-words-for-rsa");
  });
});
