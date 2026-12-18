import { ComponentFixture, TestBed } from "@angular/core/testing";
import { BehaviorSubject, of } from "rxjs";

import { DomainSettingsService } from "@bitwarden/common/autofill/services/domain-settings.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { CipherType, FieldType } from "@bitwarden/common/vault/enums";
import { FOLDER_TONES } from "@bitwarden/common/vault/keykeeper/folder-looks";
import { PickedIcon } from "@bitwarden/common/vault/keykeeper/picked-icons";
import { BUILT_IN_TEMPLATES, templateFields } from "@bitwarden/common/vault/keykeeper/templates";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { CipherViewLike } from "@bitwarden/common/vault/utils/cipher-view-like-utils";

import { KeykeeperItemTileComponent } from "./item-tile.component";
import { KeykeeperPickedIconsService } from "./picked-icons.service";

/** A 1 by 1 PNG, as the apps' core draws one. */
const ONE_PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A hidden "keykeeper.icon" field, as the apps write it. */
function iconField(value: string): FieldView {
  const field = new FieldView();
  field.name = "keykeeper.icon";
  field.value = value;
  field.type = FieldType.Hidden;
  return field;
}

describe("KeykeeperItemTileComponent", () => {
  let fixture: ComponentFixture<KeykeeperItemTileComponent>;
  let showFavicons$: BehaviorSubject<boolean>;

  const el = () => fixture.nativeElement as HTMLElement;
  const tile = () => el().querySelector<HTMLElement>("[data-tile]")!;

  const login = (name: string, uri?: string) => {
    const cipher = new CipherView();
    cipher.type = CipherType.Login;
    cipher.name = name;
    cipher.login = new LoginView();
    if (uri) {
      const u = new LoginUriView();
      u.uri = uri;
      cipher.login.uris = [u];
    }
    return cipher;
  };

  async function render(cipher: CipherViewLike, hero = false, tileSize?: number) {
    fixture = TestBed.createComponent(KeykeeperItemTileComponent);
    fixture.componentRef.setInput("cipher", cipher);
    fixture.componentRef.setInput("hero", hero);
    if (tileSize != null) {
      fixture.componentRef.setInput("tileSize", tileSize);
    }
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** The site's icon arrives at the given size. */
  function iconLoads(width: number, height: number) {
    const img = el().querySelector("img")!;
    Object.defineProperty(img, "naturalWidth", { value: width });
    Object.defineProperty(img, "naturalHeight", { value: height });
    img.dispatchEvent(new Event("load"));
    fixture.detectChanges();
  }

  /** Each login's picked icon by id, as the account's decrypted items give it. */
  let picked: Map<string, PickedIcon>;

  beforeEach(async () => {
    showFavicons$ = new BehaviorSubject(true);
    picked = new Map();
    await TestBed.configureTestingModule({
      imports: [KeykeeperItemTileComponent],
      providers: [
        {
          provide: EnvironmentService,
          useValue: {
            environment$: new BehaviorSubject({ getIconsUrl: () => "https://vault.example/icons" }),
          },
        },
        { provide: DomainSettingsService, useValue: { showFavicons$ } },
        { provide: KeykeeperPickedIconsService, useValue: { icons$: of(picked) } },
      ],
    }).compileComponents();
  });

  it("shows a login's first letter until its site's icon arrives, then the icon on white", async () => {
    await render(login("contoso Mail", "https://contoso.example/sign-in"));

    expect(tile().dataset.tile).toBe("letter");
    expect(tile().textContent?.trim()).toBe("C");
    expect(el().querySelector("img")?.getAttribute("src")).toBe(
      "https://vault.example/icons/contoso.example/icon.png",
    );

    iconLoads(32, 32);

    expect(tile().dataset.tile).toBe("site-icon");
    expect(tile().textContent?.trim()).toBe("");
  });

  it("keeps the letter when the server sends its stand-in for a site without an icon", async () => {
    await render(login("Northwind Bank", "https://northwind.example"));

    iconLoads(19, 19);

    expect(tile().dataset.tile).toBe("letter");
    expect(tile().textContent?.trim()).toBe("N");
  });

  it("asks for no icon when site icons are off", async () => {
    showFavicons$.next(false);
    await render(login("Fabrikam VPN", "https://vpn.fabrikam.example"));

    expect(el().querySelector("img")).toBeNull();
    expect(tile().textContent?.trim()).toBe("F");
  });

  it("shows a card's, a note's, and a template's flat tile", async () => {
    const card = new CipherView();
    card.type = CipherType.Card;
    card.name = "Visa ending 4242";
    await render(card);
    expect(tile().dataset.tile).toBe("category");
    expect(el().querySelector("[data-category]")?.getAttribute("data-category")).toBe("card");
    // Flat: a tint of the card's amethyst, and the glyph in the tone, not white.
    const flat = el().querySelector<HTMLElement>("[data-jewel]")!;
    expect(flat.style.getPropertyValue("--pb-jewel")).toBe("#6B30B8");
    expect(flat.style.getPropertyValue("--pb-jewel-dark")).toBe("#C6A3FF");
    expect(flat.style.getPropertyValue("--pb-jewel-tint")).toBe("rgb(107 48 184 / 0.11)");
    expect(flat.style.getPropertyValue("--pb-jewel-tint-dark")).toBe("rgb(198 163 255 / 0.14)");
    expect(flat.querySelector("svg")?.getAttribute("stroke")).toBe("currentColor");

    const wifi = new CipherView();
    wifi.type = CipherType.SecureNote;
    wifi.name = "Home Wi-Fi";
    wifi.fields = templateFields(BUILT_IN_TEMPLATES.find((t) => t.id === "wifi")!);
    await render(wifi);
    expect(el().querySelector("[data-category]")?.getAttribute("data-category")).toBe("wifi");
  });

  it("is bigger at the top of an item's page", async () => {
    await render(login("Contoso Mail"), true);

    expect(tile().style.width).toBe("52px");
    expect(tile().style.height).toBe("52px");
  });

  it("takes a size of its own, such as the web vault list's, with its corners and letter to scale", async () => {
    await render(login("Contoso Mail"), false, 40);

    expect(tile().style.width).toBe("40px");
    expect(tile().style.borderRadius).toBe("11px");
    expect(tile().querySelector("span")?.style.fontSize).toBe("18px");

    const card = new CipherView();
    card.type = CipherType.Card;
    card.name = "Visa ending 4242";
    await render(card, false, 40);
    expect(el().querySelector<HTMLElement>("[data-jewel]")?.style.width).toBe("40px");
  });

  it("shows a login's picked symbol in its tone, over its site's icon and letter", async () => {
    const bank = login("Northwind Bank", "https://northwind.example");
    bank.fields = [iconField('{"v":1,"symbol":"bank","tone":"emerald"}')];
    await render(bank);

    expect(tile().dataset.tile).toBe("picked-symbol");
    const flat = el().querySelector<HTMLElement>("[data-jewel]")!;
    const emerald = FOLDER_TONES.find((t) => t.id === "emerald")!;
    expect(flat.style.getPropertyValue("--pb-jewel")).toBe(emerald.light);
    expect(flat.style.getPropertyValue("--pb-jewel-dark")).toBe(emerald.dark);
    // Nothing is asked of the server for it, and no letter shows.
    expect(el().querySelector("img")).toBeNull();
    expect(el().textContent?.trim()).toBe("");
  });

  it("shows a login's picked picture on the white tile, from its own bytes", async () => {
    const mail = login("Contoso Mail", "https://contoso.example/sign-in");
    mail.fields = [iconField(JSON.stringify({ v: 1, png: ONE_PIXEL }))];
    await render(mail);

    expect(tile().dataset.tile).toBe("picked-picture");
    expect(el().querySelector("img")?.getAttribute("src")).toBe(
      `data:image/png;base64,${ONE_PIXEL}`,
    );
  });

  it("finds a list's login's picked icon by its id, since a list view has no fields", async () => {
    picked.set("list-1", { symbol: "key", tone: "garnet" });
    const listed = {
      id: "list-1",
      name: "Fabrikam VPN",
      type: { login: { username: "ana", uris: [] } },
    } as unknown as CipherViewLike;
    await render(listed);

    expect(tile().dataset.tile).toBe("picked-symbol");
    const garnet = FOLDER_TONES.find((t) => t.id === "garnet")!;
    expect(
      el().querySelector<HTMLElement>("[data-jewel]")!.style.getPropertyValue("--pb-jewel"),
    ).toBe(garnet.light);
  });

  it("keeps the letter, or the site's icon, for anything that isn't a picked icon", async () => {
    for (const value of [
      '{"v":2,"symbol":"bank","tone":"emerald"}',
      JSON.stringify({ v: 1, png: "javascript:alert(1)" }),
      "bank",
    ]) {
      const odd = login("Contoso Mail", "https://contoso.example/sign-in");
      odd.fields = [iconField(value)];
      await render(odd);
      expect(tile().dataset.tile).toBe("letter");
      expect(el().querySelector("img")?.getAttribute("src")).toBe(
        "https://vault.example/icons/contoso.example/icon.png",
      );
    }
    // A note's tile stays its category's, whatever it holds.
    const note = new CipherView();
    note.type = CipherType.SecureNote;
    note.name = "Note";
    note.fields = [iconField('{"v":1,"symbol":"bank","tone":"emerald"}')];
    await render(note);
    expect(tile().dataset.tile).toBe("category");
  });
});
