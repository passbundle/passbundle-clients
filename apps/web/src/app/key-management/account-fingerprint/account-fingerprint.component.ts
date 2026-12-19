import { ChangeDetectionStrategy, Component, input, OnInit, signal } from "@angular/core";

import { hybridFingerprintPhrase } from "@bitwarden/key-management";

import { SharedModule } from "../../shared/shared.module";

@Component({
  selector: "app-account-fingerprint",
  templateUrl: "account-fingerprint.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
})
export class AccountFingerprintComponent implements OnInit {
  readonly fingerprintMaterial = input.required<string>();
  /** Keykeeper: the account's or organization's quantum-safe public key. */
  readonly publicKeyBuffer = input.required<Uint8Array>();
  readonly fingerprintLabel = input.required<string>();

  protected readonly fingerprint = signal<string | undefined>(undefined);

  async ngOnInit() {
    // Keykeeper: the phrase of the account's or organization's quantum-safe
    // key, 8 words (DESIGN.md, "Quantum-safe encryption", Q8): the key that
    // organizations' keys (or account recovery keys) are wrapped to.
    const generatedFingerprint = await hybridFingerprintPhrase(
      this.fingerprintMaterial(),
      this.publicKeyBuffer(),
    );
    this.fingerprint.set(generatedFingerprint.join("-"));
  }
}
