import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperTwoStepNeededComponent } from "./two-step-needed.component";

describe("the popup's line for someone an organization can't let in without two-step login", () => {
  async function show(send: jest.Mock) {
    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepNeededComponent],
      providers: [
        { provide: ApiService, useValue: { send } },
        {
          provide: EnvironmentService,
          useValue: { environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }) },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(KeykeeperTwoStepNeededComponent);
    // The notices after it wait for its answer (vault.component's noticeTurn).
    expect(fixture.componentInstance.showing()).toBeNull();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return {
      text: (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim(),
      showing: fixture.componentInstance.showing(),
    };
  }

  it("names the organizations", async () => {
    const said = await show(
      jest.fn().mockResolvedValue({ data: [{ name: "Acme Dental" }, { name: "Lakeside Clinic" }] }),
    );
    expect(said.text).toContain("Acme Dental and Lakeside Clinic");
    expect(said.showing).toBe(true);
  });

  it.each([
    ["none do", jest.fn().mockResolvedValue({ data: [] })],
    ["the server can't be asked", jest.fn().mockRejectedValue(new Error("offline"))],
  ])("says nothing when %s, and lets the next notice show", async (_why, send) => {
    expect(await show(send)).toEqual({ text: "", showing: false });
  });
});
