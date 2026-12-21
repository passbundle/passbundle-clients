// Keykeeper: what counts as using a login (DESIGN.md, "When a login was last
// used"): filling it and copying its password note a use, through the event
// every way to do them reports, and so does opening its website. Viewing it,
// showing its password, copying another field, and filling a card don't.
import { mock } from "jest-mock-extended";
import { firstValueFrom, of } from "rxjs";

import { awaitAsync, FakeStateProvider, mockAccountServiceWith } from "../../../spec";
import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { AuthService } from "../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../auth/enums/authentication-status";
import { EventUploadService } from "../../dirt/event-logs/abstractions/event-upload.service";
import { EventType } from "../../dirt/event-logs/enums/event-type.enum";
import { EventCollectionService } from "../../dirt/event-logs/services/event-collection.service";
import { UserId } from "../../types/guid";
import { CipherService as CipherServiceAbstraction } from "../abstractions/cipher.service";
import { CipherType } from "../enums";
import { CipherService } from "../services/cipher.service";

import { dayOf } from "./last-used";
import { KEYKEEPER_LAST_USED } from "./last-used-state";

const userId = "user" as UserId;

describe("what counts as using a login", () => {
  let state: FakeStateProvider;
  const days = async () =>
    (await firstValueFrom(state.getUser(userId, KEYKEEPER_LAST_USED).state$))?.items ?? {};

  beforeEach(() => {
    state = new FakeStateProvider(mockAccountServiceWith(userId));
  });

  it("a fill of a login and a copied password note a use; a view, a shown password, another field, and a card's fill don't", async () => {
    const cipherService = mock<CipherServiceAbstraction>();
    cipherService.get.mockImplementation(
      async (id) => ({ id, type: id === "card" ? CipherType.Card : CipherType.Login }) as any,
    );
    const events = new EventCollectionService(
      cipherService,
      state,
      mock<OrganizationService>({ organizations$: () => of([]) }),
      mock<EventUploadService>(),
      // A plain object: jest-mock-extended wraps an observable given to
      // mock() in a proxy that RxJS can't subscribe to, and the test waits.
      { activeAccountStatus$: of(AuthenticationStatus.Unlocked) } as unknown as AuthService,
      mockAccountServiceWith(userId),
    );

    await events.collect(EventType.Cipher_ClientViewed, "viewed");
    await events.collect(EventType.Cipher_ClientToggledPasswordVisible, "shown");
    await events.collect(EventType.Cipher_ClientCopiedHiddenField, "field");
    await events.collect(EventType.Cipher_ClientAutofilled, "card");
    expect(await days()).toEqual({});

    await events.collect(EventType.Cipher_ClientAutofilled, "filled");
    await events.collect(EventType.Cipher_ClientCopiedPassword, "copied");
    const today = dayOf(new Date());
    expect(await days()).toEqual({ filled: today, copied: today });
  });

  it("opening a login's website from it notes a use", async () => {
    // Only what updateLastLaunchedDate reaches of the service.
    const service = {
      stateProvider: state,
      localData$: () => of({}),
      localDataState: () => ({ update: async (): Promise<null> => null }),
      getDecryptedCiphers: async (): Promise<null> => null,
    };
    await CipherService.prototype.updateLastLaunchedDate.call(
      service as unknown as CipherService,
      "opened",
      userId,
    );
    await awaitAsync();
    expect(await days()).toEqual({ opened: dayOf(new Date()) });
  });
});
