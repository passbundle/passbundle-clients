import { Dialog as CdkDialog } from "@angular/cdk/dialog";
import { ChangeDetectionStrategy, Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, Subject, of } from "rxjs";

import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { LogService } from "@bitwarden/logging";

import { DialogService } from "./dialog.service";
import { DrawerService } from "./drawer.service";

@Component({
  selector: "test-drawer",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class TestDrawerComponent {}

@Component({
  selector: "test-initial-route",
  template: "<h1>Initial Route</h1>",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class InitialRouteComponent {}

@Component({
  selector: "test-other-route",
  template: "<h1>Other Route</h1>",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class OtherRouteComponent {}

describe("DialogService", () => {
  let service: DialogService;
  let drawerService: DrawerService;
  let cdkDialog: MockProxy<CdkDialog>;
  let routerHarness: RouterTestingHarness;
  let authStatus$: BehaviorSubject<AuthenticationStatus>;
  let logService: MockProxy<LogService>;

  beforeEach(async () => {
    cdkDialog = mock<CdkDialog>();
    authStatus$ = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Unlocked);
    logService = mock<LogService>();

    TestBed.configureTestingModule({
      providers: [
        DialogService,
        { provide: CdkDialog, useValue: cdkDialog },
        {
          provide: AuthService,
          useValue: {
            getAuthStatus: () => authStatus$,
          },
        },
        { provide: LogService, useValue: logService },
        provideRouter([
          { path: "", component: InitialRouteComponent },
          { path: "other-route", component: OtherRouteComponent },
          { path: "another-route", component: OtherRouteComponent },
        ]),
      ],
    });

    routerHarness = await RouterTestingHarness.create();
    // Navigate to the initial route to set up the router state
    await routerHarness.navigateByUrl("/");

    service = TestBed.inject(DialogService);
    drawerService = TestBed.inject(DrawerService);
    jest.spyOn(drawerService, "forceCloseAll");
  });

  describe("close drawer on navigation", () => {
    it("closes the drawer when navigating to a different route with closeOnNavigation enabled", async () => {
      await service.openDrawer(TestDrawerComponent, { closeOnNavigation: true });

      // Reset the spy after openDrawer's upfront cleanup so we only measure the navigation effect.
      jest.mocked(drawerService.forceCloseAll).mockClear();

      await routerHarness.navigateByUrl("/other-route");

      expect(drawerService.forceCloseAll).toHaveBeenCalled();
    });

    it("does not close the drawer when navigating if closeOnNavigation is disabled", async () => {
      await service.openDrawer(TestDrawerComponent, { closeOnNavigation: false });

      // Reset the spy after openDrawer's upfront cleanup so we only measure the navigation effect.
      jest.mocked(drawerService.forceCloseAll).mockClear();

      await routerHarness.navigateByUrl("/other-route");

      expect(drawerService.forceCloseAll).not.toHaveBeenCalled();
    });

    it("does not close the drawer when only query params change", async () => {
      await service.openDrawer(TestDrawerComponent, { closeOnNavigation: true });

      // Reset the spy after openDrawer's upfront cleanup so we only measure the navigation effect.
      jest.mocked(drawerService.forceCloseAll).mockClear();

      await routerHarness.navigateByUrl("/?foo=bar");

      expect(drawerService.forceCloseAll).not.toHaveBeenCalled();
    });

    it("closes the drawer when the path changes but query params remain", async () => {
      await service.openDrawer(TestDrawerComponent, { closeOnNavigation: true });

      // Reset the spy after openDrawer's upfront cleanup so we only measure the navigation effect.
      jest.mocked(drawerService.forceCloseAll).mockClear();

      await routerHarness.navigateByUrl("/other-route?foo=bar");

      expect(drawerService.forceCloseAll).toHaveBeenCalled();
    });

    it("does not close the drawer by default when closeOnNavigation is not specified", async () => {
      await service.openDrawer(TestDrawerComponent);

      // Reset the spy after openDrawer's upfront cleanup so we only measure the navigation effect.
      jest.mocked(drawerService.forceCloseAll).mockClear();

      await routerHarness.navigateByUrl("/other-route");

      expect(drawerService.forceCloseAll).not.toHaveBeenCalled();
    });
  });

  // Keykeeper: an item being edited stays until its window closes.
  describe("waiting until no window is open", () => {
    let allDialogsClosed: Subject<void>;
    let done: jest.Mock;

    const wait = async () => {
      done = jest.fn();
      void service.keykeeperUntilNoneOpen().then(done);
      await settled();
    };
    const settled = async () => {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve));
    };

    beforeEach(() => {
      allDialogsClosed = new Subject();
    });

    it("doesn't wait when none is", async () => {
      Object.assign(cdkDialog, { afterAllClosed: of(undefined) });
      await wait();
      expect(done).toHaveBeenCalled();
    });

    it("waits for a dialog", async () => {
      Object.assign(cdkDialog, { afterAllClosed: allDialogsClosed });
      await wait();
      expect(done).not.toHaveBeenCalled();
      allDialogsClosed.next();
      await settled();
      expect(done).toHaveBeenCalled();
    });

    it("waits for a drawer", async () => {
      Object.assign(cdkDialog, { afterAllClosed: of(undefined) });
      await service.openDrawer(TestDrawerComponent);
      await wait();
      expect(done).not.toHaveBeenCalled();
      drawerService.pop();
      await settled();
      expect(done).toHaveBeenCalled();
    });
  });
});
