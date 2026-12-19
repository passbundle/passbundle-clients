import { NO_ERRORS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";

import { workAccountSentence } from "@bitwarden/common/admin-console/keykeeper/work-account-notice";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { PopupFooterComponent } from "../../platform/popup/layout/popup-footer.component";
import { PopupHeaderComponent } from "../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../platform/popup/layout/popup-page.component";
import { JOIN_REQUEST_KEY, StoredJoinRequest } from "../join-request";

import { KeykeeperJoinPageComponent } from "./join-page.component";

// DESIGN.md, "Work and personal", "Saying plainly what's the company's".
describe("the install command's join window", () => {
  let fixture: ComponentFixture<KeykeeperJoinPageComponent>;

  const request = (more: Partial<StoredJoinRequest>): StoredJoinRequest => ({
    id: "request-1",
    userId: "user-1",
    tokenHash: "hash",
    organizationName: "Harbor Dental",
    accountRecovery: true,
    fingerprint: null,
    adminElsewhere: [],
    ...more,
  });

  async function open(stored: StoredJoinRequest) {
    jest
      .mocked(chrome.storage.session.get)
      .mockImplementation(async () => ({ [JOIN_REQUEST_KEY]: stored }) as any);
    await TestBed.configureTestingModule({
      imports: [KeykeeperJoinPageComponent],
      providers: [{ provide: I18nService, useValue: { t: (key: string) => key } }],
      schemas: [NO_ERRORS_SCHEMA],
    })
      .overrideComponent(KeykeeperJoinPageComponent, {
        remove: { imports: [PopupPageComponent, PopupHeaderComponent, PopupFooterComponent] },
        add: { schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperJoinPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const said = () =>
    (fixture.nativeElement as HTMLElement)
      .querySelector('[data-testid="keykeeper-join-work-account"]')
      ?.textContent?.trim();

  it("says a work account's contents are the organization's, before account recovery", async () => {
    await open(request({ workAccount: true, mspName: null }));
    expect(said()).toBe(workAccountSentence("Harbor Dental"));
    const html = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(html.indexOf("keykeeper-join-work-account")).toBeLessThan(
      html.indexOf("Account recovery"),
    );
  });

  it("names the MSP for an MSP's client", async () => {
    await open(request({ workAccount: true, mspName: "Northwind IT" }));
    expect(said()).toBe(workAccountSentence("Harbor Dental", "Northwind IT"));
  });

  it("says nothing of it for an organization without Remove individual vault", async () => {
    await open(request({ workAccount: false }));
    expect(said()).toBeUndefined();
  });
});
