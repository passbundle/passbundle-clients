import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import {
  newGeneratedLogin,
  unfinishedSignup,
  withSignupFinished,
  withSignupState,
} from "@bitwarden/common/vault/keykeeper/unfinished-signup";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { ToastService } from "@bitwarden/components";

import { KeykeeperUnfinishedSignupCardComponent } from "./unfinished-signup-card.component";

const savedAt = new Date("2026-12-17T10:00:00.000Z");

/** A login saved from a sign-up, with its note. */
function savedFromSignup(): CipherView {
  const item = newGeneratedLogin("https://www.harbor-shop.test/join", "hal", "Gen-1", savedAt)!;
  item.id = "item-1";
  item.edit = true;
  item.viewPassword = true;
  return item;
}

describe("KeykeeperUnfinishedSignupCardComponent", () => {
  let fixture: ComponentFixture<KeykeeperUnfinishedSignupCardComponent>;
  let cipherService: MockProxy<CipherService>;
  let saved: CipherView[];
  let deleted: number;

  async function render(item: CipherView | null) {
    await TestBed.configureTestingModule({
      imports: [KeykeeperUnfinishedSignupCardComponent],
      providers: [
        { provide: AccountService, useValue: { activeAccount$: of({ id: "user-1" as UserId }) } },
        { provide: CipherService, useValue: cipherService },
        {
          provide: I18nService,
          useValue: {
            t: (key: string, ...p: string[]) => [key, ...p].join(" "),
            translationLocale: "en-US",
          },
        },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperUnfinishedSignupCardComponent);
    fixture.componentRef.setInput("cipher", item);
    fixture.componentInstance.saved.subscribe((s) => saved.push(s));
    fixture.componentInstance.deleted.subscribe(() => deleted++);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const card = () =>
    fixture.nativeElement.querySelector("[data-testid=keykeeper-unfinished-signup-card]");
  const button = (id: string) =>
    fixture.nativeElement.querySelector(
      `[data-testid=keykeeper-unfinished-signup-${id}]`,
    ) as HTMLButtonElement | null;

  beforeEach(() => {
    cipherService = mock<CipherService>();
    cipherService.updateWithServer.mockImplementation(async (draft) => draft);
    cipherService.softDeleteWithServer.mockResolvedValue(undefined);
    saved = [];
    deleted = 0;
  });

  it("asks whether the account got made, with Keep and Delete", async () => {
    await render(savedFromSignup());

    expect(card().textContent).toContain("keykeeperSignupUnfinishedTitle");
    expect(card().textContent).toContain("keykeeperSignupUnfinishedText");
    expect(card().textContent).toContain("www.harbor-shop.test");
    expect(button("keep")).not.toBeNull();
    expect(button("delete")).not.toBeNull();
  });

  it("says the site turned the form down when it did", async () => {
    await render(withSignupState(savedFromSignup(), "refused"));

    expect(card().textContent).toContain("keykeeperSignupRefusedText");
  });

  it("takes the note off with Keep, as an edit of the item as shown", async () => {
    const item = savedFromSignup();
    await render(item);

    button("keep")!.click();
    await fixture.whenStable();

    const [draft, , original] = cipherService.updateWithServer.mock.calls[0];
    expect(unfinishedSignup(draft)).toBeNull();
    expect(draft.login.password).toBe("Gen-1");
    expect(original).toBe(item);
    expect(saved).toHaveLength(1);
  });

  it("moves the login to the trash with Delete", async () => {
    await render(savedFromSignup());

    button("delete")!.click();
    await fixture.whenStable();

    expect(cipherService.softDeleteWithServer).toHaveBeenCalledWith("item-1", "user-1");
    expect(cipherService.updateWithServer).not.toHaveBeenCalled();
    expect(deleted).toBe(1);
  });

  it("shows nothing for an item without the note, or for someone who can't edit it", async () => {
    await render(withSignupFinished(savedFromSignup()));
    expect(card()).toBeNull();

    TestBed.resetTestingModule();
    const readOnly = savedFromSignup();
    readOnly.edit = false;
    await render(readOnly);
    expect(card()).toBeNull();
  });
});
