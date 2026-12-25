import { TestBed } from "@angular/core/testing";
import { Route, Router, UrlSegment } from "@angular/router";
import { firstValueFrom, of } from "rxjs";

import {
  KeykeeperForgotMasterPasswordComponent,
  KeykeeperLostSecondStepComponent,
  KeykeeperRecoveryCodeComponent,
  KeykeeperRecoveryEmailCodeComponent,
  KeykeeperRecoveryFinishComponent,
  KeykeeperRecoveryWaitingComponent,
} from "@bitwarden/auth/angular";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";

import { KeykeeperNotMeLinkComponent } from "./keykeeper/email-links/not-me-link.component";
import { KeykeeperRecoveryCancelLinkComponent } from "./keykeeper/email-links/recovery-cancel-link.component";
import { KeykeeperRecoverySignOutLinkComponent } from "./keykeeper/email-links/recovery-sign-out-link.component";
import { OssRoutingModule } from "./oss-routing.module";

function findRoute(candidates: Route[], path: string): Route[] {
  return candidates.flatMap((route) => [
    ...(route.path === path ? [route] : []),
    ...findRoute(route.children ?? [], path),
  ]);
}

describe("web import routes", () => {
  let routes: Route[];
  const getFeatureFlag$ = jest.fn();

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OssRoutingModule],
      providers: [{ provide: ConfigService, useValue: { getFeatureFlag$ } }],
    });
    routes = TestBed.inject(Router).config;
  });

  // The upgraded route is listed first and only matches while the flag is on; otherwise routing
  // falls through to the legacy route listed after it.
  // TODO: remove once pm-35053-import-upgrade is retired
  it("lists the flagged upgrade route before the unflagged legacy route", () => {
    const importRoutes = findRoute(routes, "import");
    expect(importRoutes).toHaveLength(2);
    expect(importRoutes[0].canMatch).toHaveLength(1);
    expect((importRoutes[0].children ?? []).map((child) => child.path)).toEqual([
      "",
      ":importType",
    ]);
    expect(importRoutes[1].canMatch).toBeUndefined();
    expect(importRoutes[1].children).toBeUndefined();
  });

  it("matches the upgrade route only while the ImportUpgrade flag is on", async () => {
    const canMatch = findRoute(routes, "import")[0].canMatch![0];
    const route = {} as Route;
    const segments = [] as UrlSegment[];

    getFeatureFlag$.mockReturnValue(of(false));
    const whenOff = await firstValueFrom(
      TestBed.runInInjectionContext(() => canMatch(route, segments)) as any,
    );
    expect(whenOff).toBe(false);
    expect(getFeatureFlag$).toHaveBeenCalledWith(FeatureFlag.ImportUpgrade);

    getFeatureFlag$.mockReturnValue(of(true));
    const whenOn = await firstValueFrom(
      TestBed.runInInjectionContext(() => canMatch(route, segments)) as any,
    );
    expect(whenOn).toBe(true);
  });
});

// Keykeeper: upstream's pages about its own products, with its name and logo in
// their videos and pictures (DESIGN.md, "Upstream's pictures of its own product").
describe("upstream's own pages", () => {
  it.each(["setup-extension", "sm-landing", "request-sm-access"])("has no %s", (path) => {
    TestBed.configureTestingModule({
      imports: [OssRoutingModule],
      providers: [{ provide: ConfigService, useValue: { getFeatureFlag$: jest.fn() } }],
    });
    expect(findRoute(TestBed.inject(Router).config, path)).toEqual([]);
  });
});

// Keykeeper: no master password hint (DESIGN.md, "No master password hint (D64)").
describe("web password hint route", () => {
  it("goes to sign-in", () => {
    TestBed.configureTestingModule({
      imports: [OssRoutingModule],
      providers: [{ provide: ConfigService, useValue: { getFeatureFlag$: jest.fn() } }],
    });
    const hint = findRoute(TestBed.inject(Router).config, "hint");
    expect(hint).toHaveLength(1);
    expect(hint[0].redirectTo).toBe("/login");
    expect(hint[0].component).toBeUndefined();
  });
});

// Keykeeper: getting back into an account (DESIGN.md, "The recovery code
// (D47.1)", "Using it", and "A lost second step (D47.4)"), one page each.
describe("web account recovery routes", () => {
  let routes: Route[];

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OssRoutingModule],
      providers: [{ provide: ConfigService, useValue: { getFeatureFlag$: jest.fn() } }],
    });
    routes = TestBed.inject(Router).config;
  });

  it.each([
    ["keykeeper-recovery/code", KeykeeperRecoveryCodeComponent],
    ["keykeeper-recovery/email-code", KeykeeperRecoveryEmailCodeComponent],
    ["keykeeper-recovery/waiting", KeykeeperRecoveryWaitingComponent],
    ["keykeeper-recovery/finish", KeykeeperRecoveryFinishComponent],
    ["keykeeper-recovery/lost-second-step", KeykeeperLostSecondStepComponent],
  ])("has %s for people signed out", (path, component) => {
    const found = findRoute(routes, path);
    expect(found).toHaveLength(1);
    expect(found[0].canActivate).toHaveLength(1);
    expect(found[0].children?.[0].component).toBe(component);
  });

  it("opens Forgot your master password? without a guard, for the lock screen's sign-out", () => {
    const found = findRoute(routes, "keykeeper-recovery");
    expect(found).toHaveLength(1);
    expect(found[0].canActivate).toBeUndefined();
    expect(found[0].children?.[0].component).toBe(KeykeeperForgotMasterPasswordComponent);
  });
});

// Keykeeper: the pages an email's links open (DESIGN.md, "Notices and Cancel",
// "Cancel", and "Sign-in history and 'This wasn't me'"): no session needed.
describe("web email link routes", () => {
  let routes: Route[];

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OssRoutingModule],
      providers: [{ provide: ConfigService, useValue: { getFeatureFlag$: jest.fn() } }],
    });
    routes = TestBed.inject(Router).config;
  });

  it.each([
    ["recovery-cancel", KeykeeperRecoveryCancelLinkComponent],
    ["recovery-sign-out", KeykeeperRecoverySignOutLinkComponent],
    ["not-me", KeykeeperNotMeLinkComponent],
  ])("opens %s without a guard, signed in or not", async (path, component) => {
    const found = findRoute(routes, path);
    expect(found).toHaveLength(1);
    expect(found[0].canActivate).toBeUndefined();
    expect(await found[0].children?.[0].loadComponent?.()).toBe(component);
  });
});
