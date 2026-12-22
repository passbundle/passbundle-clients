// Keykeeper: a passkey sign-in is a use of the login that holds the passkey,
// as a fill is (DESIGN.md, "When a login was last used"): noted once the
// sign-in is signed, and never when it's refused or cancelled. An
// organization's login's goes to its event log as a fill, which
// EventCollectionService sends only where the organization keeps one.
import { TextEncoder } from "util";

import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom, of } from "rxjs";

import { FakeStateProvider, mockAccountServiceWith } from "../../../../../spec";
import { EventCollectionService } from "../../../../dirt/event-logs/abstractions/event-collection.service";
import { EventType } from "../../../../dirt/event-logs/enums/event-type.enum";
import { UserId } from "../../../../types/guid";
import { CipherService } from "../../../../vault/abstractions/cipher.service";
import { SyncService } from "../../../../vault/abstractions/sync/sync.service.abstraction";
import { CipherType } from "../../../../vault/enums/cipher-type";
import { dayOf } from "../../../../vault/keykeeper/last-used";
import { KEYKEEPER_LAST_USED_OPEN } from "../../../../vault/keykeeper/last-used-state";
import { CipherView } from "../../../../vault/models/view/cipher.view";
import { Fido2CredentialView } from "../../../../vault/models/view/fido2-credential.view";
import { LoginView } from "../../../../vault/models/view/login.view";
import {
  Fido2AuthenticatorErrorCode,
  Fido2AuthenticatorGetAssertionParams,
} from "../../../abstractions/fido2/fido2-authenticator.service.abstraction";
import {
  Fido2UserInterfaceService,
  Fido2UserInterfaceSession,
} from "../../../abstractions/fido2/fido2-user-interface.service.abstraction";
import { Utils } from "../../../misc/utils";
import { parseCredentialId } from "../credential-id-utils";
import { Fido2AuthenticatorService } from "../fido2-authenticator.service";
import { Fido2Utils } from "../fido2-utils";

const RP_ID = "example.test";
const userId = "ana" as UserId;

/** A login holding one passkey for the site, with upstream's test key. */
function passkeyLogin(id: string, counter = 0): CipherView {
  const cipher = new CipherView();
  cipher.id = id;
  cipher.type = CipherType.Login;
  cipher.localData = {};
  const passkey = new Fido2CredentialView();
  passkey.credentialId = Utils.newGuid();
  passkey.rpId = RP_ID;
  passkey.counter = counter;
  passkey.userHandle = Fido2Utils.arrayToString(new Uint8Array(16));
  passkey.keyAlgorithm = "ECDSA";
  passkey.keyCurve = "P-256";
  passkey.discoverable = true;
  passkey.keyValue =
    "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgTC-7XDZipXbaVBlnkjlBgO16ZmqBZWejK2iYo6lV0dehRANCAASOcM2WduNq1DriRYN7ZekvZz-bRhA-qNT4v0fbp5suUFJyWmgOQ0bybZcLXHaerK5Ep1JiSrQcewtQNgLtry7f";
  cipher.login = new LoginView();
  cipher.login.fido2Credentials = [passkey];
  return cipher;
}

async function signInWith(cipher: CipherView): Promise<Fido2AuthenticatorGetAssertionParams> {
  const clientData = new TextEncoder().encode(
    JSON.stringify({ type: "webauthn.get", challenge: "abc", origin: `https://${RP_ID}` }),
  );
  return {
    rpId: RP_ID,
    hash: await crypto.subtle.digest({ name: "SHA-256" }, clientData),
    allowCredentialDescriptorList: [
      {
        id: parseCredentialId(cipher.login.fido2Credentials[0].credentialId),
        type: "public-key",
      },
    ],
    requireUserVerification: false,
    extensions: {},
    fallbackSupported: false,
  };
}

describe("a passkey sign-in, for the account's last-used days", () => {
  let state: FakeStateProvider;
  let cipherService: MockProxy<CipherService>;
  let session: MockProxy<Fido2UserInterfaceSession>;
  let authenticator: Fido2AuthenticatorService<string>;
  let events: MockProxy<EventCollectionService>;
  const days = async () =>
    (await firstValueFrom(state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).state$))?.items ?? {};

  beforeEach(() => {
    state = new FakeStateProvider(mockAccountServiceWith(userId));
    cipherService = mock<CipherService>();
    session = mock<Fido2UserInterfaceSession>();
    const userInterface = mock<Fido2UserInterfaceService<string>>();
    userInterface.newSession.mockResolvedValue(session);
    events = mock<EventCollectionService>();
    authenticator = new Fido2AuthenticatorService(
      cipherService,
      userInterface,
      mock<SyncService>({ activeUserLastSync$: () => of(new Date()) }),
      mockAccountServiceWith(userId),
      undefined,
      undefined,
      undefined,
      state,
      events,
    );
  });

  it("notes a use of the login that holds the passkey once it signs", async () => {
    const login = passkeyLogin("front-desk");
    cipherService.getAllDecrypted.mockResolvedValue([login]);
    session.pickCredential.mockResolvedValue({ cipherId: login.id, userVerified: false });

    await authenticator.getAssertion(await signInWith(login), "window");

    expect(await days()).toEqual({ "front-desk": dayOf(new Date()) });
  });

  it("reports an organization's login's sign-in to its event log as a fill; a personal one's, not at all", async () => {
    const shared = passkeyLogin("shared-cloud");
    shared.organizationId = "acme";
    const own = passkeyLogin("own-mail");
    cipherService.getAllDecrypted.mockResolvedValue([shared]);
    session.pickCredential.mockResolvedValue({ cipherId: shared.id, userVerified: false });
    await authenticator.getAssertion(await signInWith(shared), "window");

    cipherService.getAllDecrypted.mockResolvedValue([own]);
    session.pickCredential.mockResolvedValue({ cipherId: own.id, userVerified: false });
    await authenticator.getAssertion(await signInWith(own), "window");

    expect(events.collect.mock.calls).toEqual([
      [EventType.Cipher_ClientAutofilled, "shared-cloud"],
    ]);
    expect(await days()).toEqual({
      "shared-cloud": dayOf(new Date()),
      "own-mail": dayOf(new Date()),
    });
  });

  it("notes nothing when the sign-in is cancelled or refused", async () => {
    const login = passkeyLogin("front-desk");
    cipherService.getAllDecrypted.mockResolvedValue([login]);
    // Cancelled: nothing the sign-in offered was picked.
    session.pickCredential.mockResolvedValue({ cipherId: "nothing-picked", userVerified: false });
    const params = await signInWith(login);
    params.requireUserVerification = true;
    await expect(authenticator.getAssertion(params, "window")).rejects.toThrow(
      Fido2AuthenticatorErrorCode.NotAllowed,
    );

    // Refused: the person couldn't confirm it was them.
    session.pickCredential.mockResolvedValue({ cipherId: login.id, userVerified: false });
    await expect(authenticator.getAssertion(params, "window")).rejects.toThrow(
      Fido2AuthenticatorErrorCode.NotAllowed,
    );

    // Failed: the login's counter couldn't be saved, so nothing was signed.
    const counting = passkeyLogin("bank", 5);
    cipherService.getAllDecrypted.mockResolvedValue([counting]);
    cipherService.updateWithServer.mockRejectedValue(new Error("offline"));
    session.pickCredential.mockResolvedValue({ cipherId: counting.id, userVerified: false });
    await expect(authenticator.getAssertion(await signInWith(counting), "window")).rejects.toThrow(
      Fido2AuthenticatorErrorCode.Unknown,
    );

    expect(await days()).toEqual({});
    expect(events.collect).not.toHaveBeenCalled();
  });
});
