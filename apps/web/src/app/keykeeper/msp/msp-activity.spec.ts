import { ClientMspEvent, describeClientEvent, describeEvent, MspEvent } from "./msp-activity";

const event = (fields: Partial<MspEvent>): MspEvent => ({
  id: "1",
  date: "2026-10-16T09:30:00.000Z",
  event: "",
  actorEmail: "ana@northwind.test",
  organizationId: "org-1",
  organizationName: "Acme Dental",
  targetEmail: "ben@northwind.test",
  detail: null,
  ip: "127.0.0.1",
  ...fields,
});

describe("MSP activity sentences", () => {
  it.each([
    [
      {
        event: "link_code_created",
        organizationName: null,
        targetEmail: null,
        detail: "Acme Dental",
      },
      "ana@northwind.test made a code for an organization to join (for Acme Dental)",
    ],
    [
      { event: "link_code_created", organizationName: null, targetEmail: null },
      "ana@northwind.test made a code for an organization to join",
    ],
    [
      { event: "link_code_revoked", organizationName: null, detail: "Acme Dental" },
      "ana@northwind.test revoked ben@northwind.test's code for Acme Dental",
    ],
    [
      { event: "link_code_used", actorEmail: "owner@acme.test", detail: "Acme Dental" },
      "owner@acme.test used ben@northwind.test's code for Acme Dental to bring in Acme Dental",
    ],
    [
      { event: "client_joined", actorEmail: "owner@acme.test" },
      "Acme Dental joined as a client (owner@acme.test); its owner confirms your staff there",
    ],
    [
      { event: "client_joined", actorEmail: "owner@acme.test", detail: "move" },
      "Acme Dental moved here from another MSP (owner@acme.test); its owner confirms your staff there",
    ],
    [
      { event: "client_moved_away", actorEmail: "owner@acme.test" },
      "Acme Dental moved to another MSP (owner@acme.test)",
    ],
    [
      { event: "event_stream_added", detail: "SOC (webhook: https://siem.example/…)" },
      "ana@northwind.test started sending the MSP's events to SOC (webhook: https://siem.example/…)",
    ],
    [
      { event: "event_stream_removed", detail: "SOC (syslog: siem.example:6514)" },
      "ana@northwind.test stopped sending the MSP's events to SOC (syslog: siem.example:6514)",
    ],
    [
      { event: "event_stream_paused", actorEmail: null, detail: "SOC: It answered 410 Gone" },
      "The server stopped sending the MSP's events to SOC: It answered 410 Gone",
    ],
    [{ event: "msp_created", detail: "Northwind IT" }, "ana@northwind.test set up Northwind IT"],
    [
      { event: "client_created", detail: "Default policies" },
      "ana@northwind.test added the client Acme Dental with the default policies",
    ],
    [
      { event: "client_created", detail: "Business defaults" },
      "ana@northwind.test added the client Acme Dental with the default policies",
    ],
    [
      {
        event: "default_policy_changed",
        detail: "Require two-step login to on: 3 clients changed, 1 client kept its own setting",
      },
      "ana@northwind.test set the default Require two-step login to on: 3 clients changed, 1 client kept its own setting",
    ],
    [
      { event: "client_policy_default", detail: "Master password requirements" },
      "ana@northwind.test put Acme Dental back on the default Master password requirements",
    ],
    [
      {
        event: "default_policy_required",
        detail: "Require two-step login for every client: 2 clients changed, 1 client refused it",
      },
      "ana@northwind.test required Require two-step login for every client: 2 clients changed, 1 client refused it",
    ],
    [
      {
        event: "default_policy_unrequired",
        detail: "Require two-step login for every client: 1 client had its own setting before",
      },
      "ana@northwind.test stopped requiring Require two-step login for every client: 1 client had its own setting before",
    ],
    [
      { event: "joining_default_set", detail: "confirmed automatically; invitations last 2 hours" },
      "ana@northwind.test set how people join clients: confirmed automatically; invitations last 2 hours",
    ],
    [
      { event: "client_joining_set", detail: "approved by an admin; invitations last 5 days" },
      "ana@northwind.test set how people join Acme Dental: approved by an admin; invitations last 5 days",
    ],
    [
      { event: "client_joining_default" },
      "ana@northwind.test put Acme Dental back on the joining default",
    ],
    [
      { event: "client_created", detail: "No defaults" },
      "ana@northwind.test added the client Acme Dental",
    ],
    [
      { event: "staff_added", detail: "technician" },
      "ana@northwind.test added ben@northwind.test as a technician",
    ],
    [
      { event: "staff_role_changed", detail: "admin" },
      "ana@northwind.test made ben@northwind.test an admin",
    ],
    [
      { event: "staff_removed" },
      "ana@northwind.test removed ben@northwind.test from the MSP and every client",
    ],
    [
      { event: "install_token_replaced" },
      "ana@northwind.test replaced the install token for Acme Dental",
    ],
    [
      { event: "joined_with_install_command", actorEmail: "ben@northwind.test" },
      "ben@northwind.test joined Acme Dental with the install command",
    ],
    [
      { event: "install_domains_set", detail: "acme.test branch.acme.test" },
      "ana@northwind.test limited Acme Dental's install command to acme.test, branch.acme.test accounts",
    ],
    [
      { event: "install_domains_set", detail: "" },
      "ana@northwind.test let anyone with Acme Dental's install command join",
    ],
    [
      { event: "member_confirmed" },
      "ana@northwind.test confirmed ben@northwind.test in Acme Dental",
    ],
    // Keykeeper: the console or the background work let them in on its own.
    [
      { event: "member_confirmed", detail: "automatic" },
      "ana@northwind.test confirmed ben@northwind.test in Acme Dental automatically, without comparing fingerprints",
    ],
    [
      { event: "client_removed_msp", actorEmail: "owner@acme.test" },
      "Acme Dental removed this MSP (owner@acme.test)",
    ],
    [
      { event: "client_removed_staff", actorEmail: "owner@acme.test" },
      "Acme Dental removed ben@northwind.test (owner@acme.test); they stay out until Acme Dental invites them again",
    ],
    [
      { event: "client_removed_staff", actorEmail: null },
      "Acme Dental removed ben@northwind.test (its directory); they stay out until Acme Dental invites them again",
    ],
    [
      { event: "client_revoked_staff", actorEmail: "owner@acme.test" },
      "Acme Dental revoked ben@northwind.test (owner@acme.test); they stay out until Acme Dental restores them",
    ],
    [
      { event: "templates_collection_gone", actorEmail: null, targetEmail: null },
      "Acme Dental deleted its Templates folder; the next template sent there makes a new one",
    ],
    [
      { event: "script_token_created", detail: "Join domain: 2 items" },
      'ana@northwind.test made the script token "Join domain" for Acme Dental (2 items)',
    ],
    [
      { event: "script_token_created", detail: "Backup: nightly: 1 item" },
      'ana@northwind.test made the script token "Backup: nightly" for Acme Dental (1 item)',
    ],
    [
      { event: "script_token_revoked", detail: "Join domain" },
      'ana@northwind.test revoked the script token "Join domain" for Acme Dental',
    ],
    [
      {
        event: "script_token_new_address",
        actorEmail: null,
        detail: "Join domain",
        ip: "203.0.113.7",
      },
      'The script token "Join domain" for Acme Dental was used from a new address, 203.0.113.7',
    ],
    [
      { event: "provisioning_token_created" },
      "ana@northwind.test made a provisioning token for Acme Dental",
    ],
    [
      { event: "provisioning_token_replaced" },
      "ana@northwind.test replaced Acme Dental's provisioning token",
    ],
    [
      { event: "provisioning_token_revoked" },
      "ana@northwind.test revoked Acme Dental's provisioning token",
    ],
    [
      { event: "provisioning_let_in", detail: "3 people" },
      "ana@northwind.test let in 3 people Microsoft Entra ID added to Acme Dental",
    ],
    [{ event: "sso_turned_on" }, "ana@northwind.test turned on single sign-on for Acme Dental"],
    [{ event: "sso_turned_off" }, "ana@northwind.test turned off single sign-on for Acme Dental"],
    [
      { event: "sso_settings_changed", detail: "tenant, client secret" },
      "ana@northwind.test changed Acme Dental's single sign-on settings (tenant, client secret)",
    ],
    [
      { event: "sso_domain_added", detail: "acmedental.com" },
      "ana@northwind.test added the domain acmedental.com to Acme Dental's single sign-on",
    ],
    [
      { event: "sso_domain_verified", detail: "acmedental.com" },
      "ana@northwind.test verified the domain acmedental.com for Acme Dental",
    ],
    [
      { event: "sso_domain_removed", detail: "acmedental.com" },
      "ana@northwind.test removed the domain acmedental.com from Acme Dental's single sign-on",
    ],
    [
      { event: "sso_api_keys_replaced", detail: "3" },
      "ana@northwind.test replaced the API keys of 3 members who must use Acme Dental's single sign-on",
    ],
    [
      { event: "sso_unlinked", targetEmail: "ben@acmedental.com" },
      "ana@northwind.test unlinked ben@acmedental.com's single sign-on in Acme Dental",
    ],
    [
      {
        event: "admin_two_step_default_set",
        detail: "Two-step login for admins to off: 2 clients changed",
      },
      "ana@northwind.test set the default Two-step login for admins to off: 2 clients changed",
    ],
    [
      { event: "staff_two_step_set", detail: "off" },
      "ana@northwind.test stopped requiring two-step login of the MSP's staff",
    ],
    [
      { event: "staff_two_step_set", detail: "on" },
      "ana@northwind.test required two-step login of the MSP's staff",
    ],
    [
      { event: "client_admin_two_step_set", detail: "off" },
      "ana@northwind.test stopped requiring two-step login of Acme Dental's admins",
    ],
    [
      { event: "client_everyone_two_step_set", detail: "on" },
      "ana@northwind.test required two-step login of everyone in Acme Dental",
    ],
    [
      { event: "client_everyone_two_step_set", detail: "off" },
      "ana@northwind.test stopped requiring two-step login of everyone in Acme Dental",
    ],
    [
      { event: "client_password_change_set", detail: "off" },
      "ana@northwind.test turned off assisted password change in Acme Dental",
    ],
    [
      { event: "client_password_change_set", detail: "on" },
      "ana@northwind.test turned on assisted password change in Acme Dental",
    ],
    [
      { event: "client_browser_autofill_set", detail: "off" },
      "ana@northwind.test turned off the browsers' card and address autofill in Acme Dental",
    ],
    [
      { event: "client_browser_autofill_set", detail: "offAndImport" },
      "ana@northwind.test turned off the browsers' card and address autofill in Acme Dental, offering to bring them in",
    ],
    [
      { event: "client_browser_autofill_set", detail: "unchanged" },
      "ana@northwind.test left the browsers' card and address autofill as they are in Acme Dental",
    ],
    [
      { event: "client_passkey_ask_again_set", detail: "off" },
      "ana@northwind.test stopped asking Acme Dental's people again before a passkey sign-in",
    ],
    [
      { event: "client_passkey_ask_again_set", detail: "everySite" },
      "ana@northwind.test had Acme Dental's people asked again before a passkey sign-in on every site",
    ],
    [
      { event: "client_passkey_ask_again_set", detail: "chosenSites" },
      "ana@northwind.test had Acme Dental's people asked again before a passkey sign-in on chosen sites",
    ],
    [
      { event: "client_member_health_set", detail: "off" },
      "ana@northwind.test turned off Members' own passwords in Acme Dental",
    ],
    [
      { event: "client_member_health_set", detail: "on" },
      "ana@northwind.test turned on Members' own passwords in Acme Dental",
    ],
    [
      { event: "client_extension_inventory_set", detail: "off" },
      "ana@northwind.test turned off Browser extensions on computers in Acme Dental",
    ],
    [
      { event: "client_extension_inventory_set", detail: "on" },
      "ana@northwind.test turned on Browser extensions on computers in Acme Dental",
    ],
    [
      { event: "staff_invited", detail: "admin" },
      "ana@northwind.test invited ben@northwind.test to join as an admin",
    ],
    [
      {
        event: "staff_access_changed",
        detail: "Acme Dental, custom role (manage users), no vault items, no install commands",
      },
      "ana@northwind.test set ben@northwind.test's access: Acme Dental, custom role (manage users), no vault items, no install commands",
    ],
    [{ event: "something_new" }, "Something new in Acme Dental (by ana@northwind.test)"],
  ])("%j reads as %s", (fields, sentence) => {
    expect(describeEvent(event(fields))).toBe(sentence);
  });

  it("still reads when names are gone", () => {
    expect(
      describeEvent(
        event({
          event: "member_confirmed",
          actorEmail: null,
          organizationName: null,
          targetEmail: null,
        }),
      ),
    ).toBe("Someone confirmed someone in a client");
  });

  it("names templates the person can see, and calls others a template", () => {
    const names = (id: string) => (id === "4f6c-fw" ? "Firewall" : undefined);
    expect(
      describeEvent(event({ event: "template_added", detail: "4f6c-fw:every client" }), names),
    ).toBe("ana@northwind.test added the template Firewall for every client");
    expect(
      describeEvent(event({ event: "template_changed", detail: "4f6c-fw:2 clients" }), names),
    ).toBe("ana@northwind.test changed which clients get Firewall: 2 clients");
    expect(
      describeEvent(event({ event: "template_sent", detail: "4f6c-fw:1 client" }), names),
    ).toBe("Firewall was applied to Acme Dental (by ana@northwind.test)");
    expect(
      describeEvent(
        event({ event: "template_sent", detail: "4f6c-fw:3 clients", organizationName: null }),
        names,
      ),
    ).toBe("Firewall was applied to 3 clients (by ana@northwind.test)");
    expect(describeEvent(event({ event: "template_stopped", detail: "other-id" }), names)).toBe(
      "ana@northwind.test removed a template",
    );
  });

  it("says which client's Templates folder was set", () => {
    expect(describeEvent(event({ event: "templates_collection_set" }))).toBe(
      "ana@northwind.test set Acme Dental's Templates folder",
    );
  });

  it("says which client is marked as the MSP's own company, and which no longer is", () => {
    expect(describeEvent(event({ event: "own_company_marked" }))).toBe(
      "ana@northwind.test marked Acme Dental as the MSP's own company",
    );
    expect(describeEvent(event({ event: "own_company_cleared" }))).toBe(
      "ana@northwind.test stopped marking Acme Dental as the MSP's own company",
    );
  });

  it("says who pays for a client", () => {
    expect(describeEvent(event({ event: "client_billed_to_pool" }))).toBe(
      "ana@northwind.test set Acme Dental to be billed to the MSP's pool",
    );
    expect(describeEvent(event({ event: "client_pays_directly" }))).toBe(
      "ana@northwind.test set Acme Dental to pay for PassBundle directly",
    );
  });

  it("reads an event it has no sentence for yet, never as the bare code", () => {
    expect(describeEvent(event({ event: "client_seat_report" }))).toBe(
      "Client seat report in Acme Dental (by ana@northwind.test)",
    );
    expect(
      describeEvent(event({ event: "something_new", organizationName: null, actorEmail: null })),
    ).toBe("Something new (by Someone)");
  });
});

const clientEvent = (fields: Partial<ClientMspEvent>): ClientMspEvent => ({
  id: "1",
  date: "2026-11-17T09:30:00.000Z",
  event: "",
  actorEmail: "ana@northwind.test",
  targetEmail: "ben@northwind.test",
  detail: null,
  ...fields,
});

describe("What the MSP did, as the client's own people read it", () => {
  it.each([
    [
      { event: "client_created", detail: "Default policies" },
      "ana@northwind.test set up your organization as a client of Northwind IT, with its default policies",
    ],
    [
      { event: "client_created", detail: "No defaults" },
      "ana@northwind.test set up your organization as a client of Northwind IT",
    ],
    [
      { event: "client_joined", actorEmail: "owner@acme.test" },
      "owner@acme.test made your organization a client of Northwind IT",
    ],
    [
      { event: "client_joined", actorEmail: "owner@acme.test", detail: "move" },
      "owner@acme.test made your organization a client of Northwind IT, moving it from its MSP before",
    ],
    [
      { event: "client_staff_added", detail: "owner" },
      "ana@northwind.test added ben@northwind.test to your organization as an owner",
    ],
    [
      { event: "client_staff_added", detail: "admin" },
      "ana@northwind.test added ben@northwind.test to your organization as an admin",
    ],
    [
      { event: "client_staff_added", detail: "custom" },
      "ana@northwind.test added ben@northwind.test to your organization with a custom role",
    ],
    [
      { event: "client_staff_role_changed", detail: "custom items" },
      "ana@northwind.test changed ben@northwind.test's role in your organization: now with a custom role that sees every item",
    ],
    [
      { event: "client_staff_removed" },
      "ana@northwind.test removed ben@northwind.test from your organization",
    ],
    [
      { event: "member_confirmed" },
      "ana@northwind.test confirmed ben@northwind.test in your organization",
    ],
    [
      { event: "member_confirmed", detail: "automatic" },
      "ana@northwind.test confirmed ben@northwind.test in your organization automatically, without comparing fingerprints",
    ],
    [
      { event: "install_token_replaced" },
      "ana@northwind.test replaced your organization's install command",
    ],
    [
      { event: "install_domains_set", detail: "acme.test branch.acme.test" },
      "ana@northwind.test limited your organization's install command to acme.test, branch.acme.test accounts",
    ],
    [
      { event: "install_domains_set", detail: "" },
      "ana@northwind.test let anyone with your organization's install command join",
    ],
    [
      { event: "joined_with_install_command", actorEmail: "ben@northwind.test" },
      "ben@northwind.test joined your organization with the install command",
    ],
    [
      { event: "client_policy_pushed", detail: "Master password requirements to on" },
      "ana@northwind.test set Master password requirements to on in your organization, as Northwind IT's default",
    ],
    [
      { event: "client_policy_required", detail: "Require two-step login" },
      "ana@northwind.test required Require two-step login for every client of Northwind IT, including your organization",
    ],
    [
      { event: "client_policy_default", detail: "Vault lock" },
      "ana@northwind.test put your organization back on Northwind IT's default Vault lock",
    ],
    [
      { event: "client_template_sent", detail: "4f6c-fw" },
      "ana@northwind.test sent your organization a template from Northwind IT",
    ],
    [
      { event: "templates_collection_set", detail: "collection-1" },
      "ana@northwind.test made your organization's Templates folder, for Northwind IT's templates",
    ],
    [
      { event: "own_company_marked" },
      "ana@northwind.test marked your organization as Northwind IT's own company",
    ],
    [
      { event: "own_company_cleared" },
      "ana@northwind.test stopped marking your organization as Northwind IT's own company",
    ],
    [
      { event: "client_billed_to_pool" },
      "ana@northwind.test set your organization to be billed to Northwind IT's pool, so Northwind IT pays for it",
    ],
    [
      { event: "client_pays_directly" },
      "ana@northwind.test set your organization to pay for PassBundle directly, so its owners pay for it on its Plan page",
    ],
  ])("%j", (fields, sentence) => {
    expect(describeClientEvent(clientEvent(fields), "Northwind IT")).toBe(sentence);
  });

  it('names nothing but the organization itself, as "your organization"', () => {
    for (const event of [
      "client_created",
      "client_staff_added",
      "client_staff_removed",
      "member_confirmed",
      "install_token_replaced",
      "joined_with_install_command",
      "client_policy_pushed",
    ]) {
      expect(describeClientEvent(clientEvent({ event }), "Northwind IT")).toMatch(
        /your organization/,
      );
    }
  });

  it("reads an entry it has no sentence for yet, never as the bare code", () => {
    expect(describeClientEvent(clientEvent({ event: "client_seat_report" }), "Northwind IT")).toBe(
      "Client seat report (by ana@northwind.test)",
    );
    expect(
      describeClientEvent(
        clientEvent({ event: "something_new", actorEmail: null }),
        "Northwind IT",
      ),
    ).toBe("Something new (by Someone)");
  });
});
