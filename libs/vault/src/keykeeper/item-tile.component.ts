import { AsyncPipe } from "@angular/common";
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { toObservable } from "@angular/core/rxjs-interop";
import { combineLatest, distinctUntilChanged, map, Observable, of, startWith, tap } from "rxjs";

import { DomainSettingsService } from "@bitwarden/common/autofill/services/domain-settings.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { buildCipherIcon } from "@bitwarden/common/vault/icon/build-cipher-icon";
import {
  categoryOfItem,
  isServerFallbackIcon,
  KeykeeperCategoryLook,
  tileLetter,
} from "@bitwarden/common/vault/keykeeper/categories";
import {
  PickedIcon,
  pickedIconOf,
  pickedPictureSource,
  pickedSymbolLook,
} from "@bitwarden/common/vault/keykeeper/picked-icons";
import {
  CipherViewLike,
  CipherViewLikeUtils,
} from "@bitwarden/common/vault/utils/cipher-view-like-utils";

import { KeykeeperCategoryTileComponent } from "./category-tile.component";
import { KeykeeperPickedIconsService } from "./picked-icons.service";

/** A login's picked icon, as the tile draws it: a symbol's look, or a picture's address. */
type PickedTile =
  { look: KeykeeperCategoryLook; picture?: undefined } | { picture: string; look?: undefined };

/**
 * Keykeeper: an item's tile in lists and at the top of its page (DESIGN.md,
 * "The look"). A login shows its site's icon on a white tile when the server
 * has one, otherwise its first letter on a tint of the login color, so a list
 * is never a column of identical keys. Everything else, and items made from a
 * template with its own color, shows its category's flat tile. A login's
 * picked icon (picked-icons.ts) wins over all of that: a symbol as a flat
 * tile in its tone, or a picture on the white tile. Decorative: the item's
 * name is always beside it.
 */
@Component({
  selector: "vault-keykeeper-item-tile",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncPipe, KeykeeperCategoryTileComponent],
  template: `
    @let picked = picked$ | async;
    @let image = image$ | async;
    @if (picked?.look) {
      <vault-keykeeper-category-tile
        [look]="picked.look"
        [size]="size()"
        [attr.data-tile]="'picked-symbol'"
      />
    } @else if (picked?.picture) {
      <span
        data-site
        [attr.data-hero]="hero() || null"
        [style.width.px]="size()"
        [style.height.px]="size()"
        [style.border-radius.px]="radius()"
        [attr.data-tile]="'picked-picture'"
        aria-hidden="true"
      >
        <img
          [src]="picked.picture"
          alt=""
          [style.width.px]="imageSize()"
          [style.height.px]="imageSize()"
        />
      </span>
    } @else if (category() === "login" && (letter() || image)) {
      <span
        data-site
        [attr.data-hero]="hero() || null"
        [style.width.px]="size()"
        [style.height.px]="size()"
        [style.border-radius.px]="radius()"
        [attr.data-tile]="image && imageLoaded() ? 'site-icon' : 'letter'"
        aria-hidden="true"
      >
        @if (image) {
          <img
            [src]="image"
            alt=""
            decoding="async"
            loading="lazy"
            [style.width.px]="imageSize()"
            [style.height.px]="imageSize()"
            [attr.data-pending]="imageLoaded() ? null : ''"
            (load)="onImageLoad($any($event.target))"
            (error)="imageLoaded.set(false)"
          />
        }
        @if (!image || !imageLoaded()) {
          <span [style.font-size.px]="letterSize()">{{ letter() }}</span>
        }
      </span>
    } @else {
      <vault-keykeeper-category-tile
        [category]="category()"
        [size]="size()"
        [attr.data-tile]="'category'"
      />
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    /* The colors are tokens in brand/look.css, light and dark, with these as
       the fallback. */
    [data-site] {
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      overflow: hidden;
      background: var(--pb-letter-bg, #e3e9f8);
      border: 1px solid var(--pb-letter-bg, #e3e9f8);
      color: var(--pb-letter, #1d3c99);
      font-weight: 700;
      line-height: 1;
    }
    [data-site][data-tile="site-icon"],
    [data-site][data-tile="picked-picture"] {
      background: var(--pb-site-bg, #ffffff);
      border-color: var(--pb-site-edge, #dce5e1);
    }
    [data-site][data-hero] {
      box-shadow: 0 4px 12px rgb(16 32 27 / 0.08);
    }
    img[data-pending] {
      position: absolute;
      visibility: hidden;
    }
    :host-context(.theme_dark) [data-site] {
      background: var(--pb-letter-bg, #1c2a4a);
      border-color: var(--pb-letter-bg, #1c2a4a);
      color: var(--pb-letter, #9db4f2);
    }
    :host-context(.theme_dark) [data-site][data-tile="site-icon"],
    :host-context(.theme_dark) [data-site][data-tile="picked-picture"] {
      background: var(--pb-site-bg, #f2f4f7);
      border-color: var(--pb-site-bg, #f2f4f7);
    }
    :host-context(.theme_dark) [data-site][data-hero] {
      box-shadow: 0 6px 16px rgb(0 0 0 / 0.35);
    }
    img {
      display: block;
      object-fit: contain;
    }
  `,
})
export class KeykeeperItemTileComponent {
  private readonly environmentService = inject(EnvironmentService);
  private readonly domainSettingsService = inject(DomainSettingsService);
  /** Each login's picked icon by its id, for list views, which have no fields. */
  private readonly pickedIcons = inject(KeykeeperPickedIconsService, { optional: true });

  readonly cipher = input.required<CipherViewLike>();
  /** The big tile at the top of an item's page, instead of a list's. */
  readonly hero = input(false, { transform: booleanAttribute });
  /** A size of its own, in pixels, such as the web vault's (40 in its list, 56 on top of an item). */
  readonly tileSize = input<number | undefined>(undefined);

  protected readonly imageLoaded = signal(false);

  protected readonly size = computed(() => this.tileSize() ?? (this.hero() ? 52 : 36));
  protected readonly radius = computed(() => this.scaled(0.28, 14, 10));
  protected readonly imageSize = computed(() => this.scaled(0.58, 30, 22));
  protected readonly letterSize = computed(() => this.scaled(0.44, 24, 16));

  /** A share of the size it was given, or the hero's or the list's own. */
  private scaled(share: number, hero: number, list: number): number {
    const size = this.tileSize();
    if (size != null) {
      return Math.round(size * share);
    }
    return this.hero() ? hero : list;
  }

  protected readonly category = computed(() => {
    const cipher = this.cipher();
    return categoryOfItem({
      type: CipherViewLikeUtils.getType(cipher),
      fields: "fields" in cipher ? (cipher.fields as { name?: string; value?: string }[]) : null,
    });
  });

  protected readonly letter = computed(() => tileLetter(this.cipher().name));

  /**
   * The server answers with its own small globe when a site has no icon of
   * its own; that one counts as no icon, so the tile shows the letter.
   */
  protected onImageLoad(img: HTMLImageElement) {
    this.imageLoaded.set(!isServerFallbackIcon(img.naturalWidth, img.naturalHeight));
  }

  /**
   * A login's picked icon: from its own fields where it has them (an item's
   * page, reports), else from the account's decrypted items by its id (a
   * list's list views). Nothing is fetched for it.
   */
  protected readonly picked$: Observable<PickedTile | null> = combineLatest([
    toObservable(this.cipher),
    this.pickedIcons?.icons$ ?? of(new Map<string, PickedIcon>()),
  ]).pipe(
    map(([cipher, icons]): PickedIcon | undefined => {
      if (CipherViewLikeUtils.getType(cipher) !== CipherType.Login) {
        return undefined;
      }
      if (!CipherViewLikeUtils.isCipherListView(cipher)) {
        return pickedIconOf(cipher);
      }
      return cipher.id ? icons.get(String(cipher.id)) : undefined;
    }),
    map((icon): PickedTile | null => {
      if (icon == null) {
        return null;
      }
      return "png" in icon
        ? { picture: pickedPictureSource(icon) }
        : { look: pickedSymbolLook(icon) };
    }),
    distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  );

  /** The site's icon from the server's icon service, when favicons are on. */
  protected readonly image$ = combineLatest([
    this.environmentService.environment$.pipe(map((env) => env.getIconsUrl())),
    this.domainSettingsService.showFavicons$,
    toObservable(this.cipher),
  ]).pipe(
    map(([iconsUrl, showFavicons, cipher]) => {
      const icon = buildCipherIcon(iconsUrl, cipher, showFavicons);
      return icon.imageEnabled ? icon.image : null;
    }),
    distinctUntilChanged(),
    tap(() => this.imageLoaded.set(false)),
    startWith(null),
  );
}
