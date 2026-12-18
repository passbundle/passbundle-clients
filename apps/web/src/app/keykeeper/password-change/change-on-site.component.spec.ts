import { signal, WritableSignal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { BehaviorSubject, of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { WalkResult } from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import { ChangeOnSiteRows, KeykeeperChangeOnSiteComponent } from "./change-on-site.component";
import { KeykeeperPasswordChangeHandOffService } from "./password-change-hand-off.service";

function login(id: string, more: Partial<CipherView> = {}): CipherView {
  const item = new CipherView();
  item.id = id;
  item.name = `Login ${id}`;
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.password = "old-password-1";
  const website = new LoginUriView();
  website.uri = `https://${id}.example.test/login`;
  item.login.uris = [website];
  return Object.assign(item, more);
}

describe("KeykeeperChangeOnSiteComponent", () => {
  let fixture: ComponentFixture<KeykeeperChangeOnSiteComponent>;
  let organizations$: BehaviorSubject<Organization[]>;
  let results: WritableSignal<ReadonlyMap<string, WalkResult>>;
  let handOff: { handOff: jest.Mock; watch: jest.Mock; results: typeof results };
  let unwatch: jest.Mock;

  function show(cipher: CipherView, rows: ChangeOnSiteRows = () => [cipher]) {
    fixture = TestBed.createComponent(KeykeeperChangeOnSiteComponent);
    fixture.componentRef.setInput("cipher", cipher);
    fixture.componentRef.setInput("list", "offboarding");
    fixture.componentRef.setInput("rows", rows);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const button = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid="keykeeper-change-on-site"]');

  beforeEach(() => {
    organizations$ = new BehaviorSubject<Organization[]>([]);
    results = signal<ReadonlyMap<string, WalkResult>>(new Map());
    unwatch = jest.fn();
    handOff = {
      handOff: jest.fn(async () => true),
      watch: jest.fn(() => unwatch),
      results,
    };
    TestBed.configureTestingModule({
      imports: [KeykeeperChangeOnSiteComponent],
      providers: [
        { provide: KeykeeperPasswordChangeHandOffService, useValue: handOff },
        { provide: OrganizationService, useValue: { organizations$: () => organizations$ } },
        { provide: AccountService, useValue: { activeAccount$: of({ id: "user-1" }) } },
        {
          provide: I18nService,
          // The i18n pipe passes its unused arguments as undefined: they say nothing.
          useValue: {
            t: (key: string, ...args: (string | undefined)[]) =>
              [key, ...args.filter((a) => a != null)].join(" "),
          },
        },
      ],
    });
  });

  it("shows only where the person may change the login's password with the extension", () => {
    expect(button(show(login("a")))).not.toBeNull();
    expect(button(show(login("b", { viewPassword: false })))).toBeNull();
    expect(button(show(login("c", { edit: false })))).toBeNull();

    // An organization's login: only where the organization allows it.
    const shared = login("d", { organizationId: "org-1" });
    expect(button(show(shared))).toBeNull();
    organizations$.next([{ id: "org-1", keykeeperPasswordChange: true } as Organization]);
    expect(button(show(shared))).not.toBeNull();
  });

  it("names the login for screen readers", () => {
    expect(button(show(login("a")))?.getAttribute("aria-label")).toBe(
      "keykeeperChangeOnSiteFor Login a",
    );
  });

  it("hands the login over with the list's logins it may change, in the order shown", async () => {
    const a = login("a");
    const b = login("b", { edit: false });
    const c = login("c");
    show(a, async () => [b, a, c]);

    await fixture.componentInstance["change"]();

    expect(handOff.handOff).toHaveBeenCalledWith("a", "offboarding", ["a", "c"]);
  });

  it("shows how the change went, in words", () => {
    const el = show(login("a"));
    expect(el.querySelector('[data-testid="keykeeper-change-result"]')).toBeNull();

    results.set(new Map([["a", "refused"]]));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="keykeeper-change-result"]')?.textContent?.trim()).toBe(
      "keykeeperChangeResultRefused",
    );
  });

  it("asks about its login while it's shown, and stops when it goes", () => {
    show(login("a"));
    expect(handOff.watch).toHaveBeenCalledWith("a");
    fixture.destroy();
    expect(unwatch).toHaveBeenCalled();
  });
});
