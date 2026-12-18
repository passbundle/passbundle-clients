import { signal, WritableSignal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { BehaviorSubject, of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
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

type OwnItems = Record<string, { edit: boolean; viewPassword: boolean }>;

/** The person's own vault, as their sync holds it: each item with what they may do with it. */
const vaultOf = (...items: CipherView[]): OwnItems =>
  Object.fromEntries(items.map((i) => [i.id, { edit: i.edit, viewPassword: i.viewPassword }]));

describe("KeykeeperChangeOnSiteComponent", () => {
  let fixture: ComponentFixture<KeykeeperChangeOnSiteComponent>;
  let ownItems$: BehaviorSubject<OwnItems>;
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
    ownItems$ = new BehaviorSubject<OwnItems>(vaultOf(login("a")));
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
        { provide: CipherService, useValue: { ciphers$: () => ownItems$ } },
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
    const a = login("a");
    const b = login("b", { viewPassword: false });
    const c = login("c", { edit: false });
    const shared = login("d", { organizationId: "org-1" });
    ownItems$.next(vaultOf(a, b, c, shared));
    expect(button(show(a))).not.toBeNull();
    expect(button(show(b))).toBeNull();
    expect(button(show(c))).toBeNull();

    // An organization's login: only where the organization allows it.
    expect(button(show(shared))).toBeNull();
    organizations$.next([{ id: "org-1", keykeeperPasswordChange: true } as Organization]);
    expect(button(show(shared))).not.toBeNull();
  });

  it("goes by the person's own vault for items the admin console loaded, which never say who may edit", async () => {
    organizations$.next([{ id: "org-1", keykeeperPasswordChange: true } as Organization]);
    const listed = (id: string) => login(id, { organizationId: "org-1", edit: false });
    const [shop, payroll, readOnly, elsewhere] = ["shop", "payroll", "read", "none"].map(listed);
    ownItems$.next({
      shop: { edit: true, viewPassword: true },
      payroll: { edit: true, viewPassword: true },
      read: { edit: false, viewPassword: true },
    });

    expect(button(show(readOnly))).toBeNull();
    expect(button(show(elsewhere))).toBeNull();
    expect(button(show(shop, () => [readOnly, payroll, elsewhere, shop]))).not.toBeNull();
    await fixture.componentInstance["change"]();
    expect(handOff.handOff).toHaveBeenCalledWith("shop", "offboarding", ["payroll", "shop"]);
  });

  it("shows once the person's own vault has synced", () => {
    ownItems$.next({});
    const el = show(login("a"));
    expect(button(el)).toBeNull();

    ownItems$.next(vaultOf(login("a")));
    fixture.detectChanges();
    expect(button(el)).not.toBeNull();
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
    ownItems$.next(vaultOf(a, b, c));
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
