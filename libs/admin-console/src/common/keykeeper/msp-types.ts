// Keykeeper: the shapes of the MSP API (/api/keykeeper/msp on the server),
// shared by the web vault's MSP console and the MSP work that runs in the
// background of the web vault and the browser extension.

export type MspRole = "admin" | "technician";

/** The defaults a new client starts with. "business" is the Business preset. */
export type ClientPreset = "business" | "none";

/**
 * What "New organization" makes, outside any MSP: "business" is the Business
 * preset, and "family" (for "A family or a group") is upstream's
 * organization, which the server remembers was made as a family, so it has
 * the family invite link on any server (DESIGN.md, "A family's invite link").
 */
export type OrganizationPreset = "business" | "family";

export type MspSummary = { id: string; name: string; role: MspRole };

export type MspClient = {
  id: string;
  name: string;
  createdAt: string;
  preset: "business" | null;
  members: { confirmed: number; accepted: number; invited: number; revoked: number };
  /**
   * The caller's own membership there, if any. Status 2 is confirmed; type 0 is
   * owner and 1 admin. vaultItems: whether they see every item there.
   */
  you: { memberId: string; status: number; type: number; vaultItems?: boolean } | null;
  /** Provisioning from Microsoft Entra ID, when the client has a token. Older servers leave it out. */
  provisioning?: { lastUsedAt: string | null } | null;
  /**
   * The client seal: that a browser holding the client's key made it this
   * MSP's client (join-seals.ts). Apps write into a client only where it
   * checks out. Older servers and older clients have none.
   */
  seal?: string | null;
  /**
   * The MSP's people this client removed or revoked itself. They stay out of
   * it: the MSP's changes never add them there again. Older servers leave it out.
   */
  removedByClient?: { userId: string; email: string | null; revoked: boolean; at: string }[];
  /**
   * How many people the client removed since its install command's token was
   * made. Each may still have the command, so the console offers to replace
   * the token. Older servers leave it out.
   */
  removedSinceToken?: number;
  /**
   * The organization was one of its own and joined with a code its owner
   * entered: its own owner confirms the MSP's first people there (DESIGN.md,
   * "An organization that already uses PassBundle"). Older servers leave it
   * out.
   */
  joinedWithCode?: boolean;
  /**
   * Who pays for the client, where plans are enforced: false is "Billed to
   * our pool", the default, and true "The client pays directly" (DESIGN.md,
   * "Who pays for a client"). Null on a server that doesn't enforce plans,
   * which bills nobody, and left out by older servers: then the console has
   * no such choice.
   */
  clientPays?: boolean | null;
  /**
   * The client's own owners, invited or joined: never one of the MSP's
   * people. Where plans are enforced, 30 days after the MSP's plan ends only
   * they can open its items (DESIGN.md, "Every client names one of its own
   * people as an owner"). Older servers leave it out.
   */
  ownOwners?: { email: string; joined: boolean }[];
};

/** The custom role permissions the server enforces. */
export type CustomPermissions = {
  manageUsers: boolean;
  manageResetPassword: boolean;
  managePolicies: boolean;
  accessEventLogs: boolean;
  accessImportExport: boolean;
};

/**
 * What a technician gets in the MSP's clients: every client or chosen ones,
 * admin or a custom role inside them, and whether they see install commands.
 * MSP admins are owners of every client, so they have none.
 */
export type TechnicianCustomRole = { permissions: CustomPermissions; vaultItems: boolean };

export type TechnicianAccess = {
  allClients: boolean;
  /** With allClients false, the clients they reach. */
  clients: string[];
  /** A custom role in each client, or null for admin. vaultItems: every item there. */
  custom: TechnicianCustomRole | null;
  installCommands: boolean;
  /**
   * Script access: they make, see, and revoke script tokens in each client
   * they reach where they're an admin. Older servers leave it out (none).
   */
  scriptAccess?: boolean;
  /**
   * Clients where their role differs from `custom`: a custom role there, or
   * null for admin. Each client once, and only clients they reach. Older
   * servers leave it out.
   */
  clientRoles?: { client: string; custom: TechnicianCustomRole | null }[];
};

export type MspStaffMember = {
  userId: string;
  email: string;
  name: string | null;
  role: MspRole;
  /** A technician's access. Only MSP admins see it. */
  access: TechnicianAccess | null;
  /** Clients that removed or revoked this person themselves. Older servers leave it out. */
  removedByClient?: { organizationId: string; revoked: boolean; at: string }[];
  /**
   * The public key the server holds for them (base64 SPKI), which clients'
   * keys are encrypted to, for their fingerprint phrase. Older servers leave
   * it out.
   */
  publicKey?: string | null;
  /**
   * Keykeeper: their account's quantum-safe public key, which clients' keys
   * are wrapped to, and their fingerprint phrase is made from (DESIGN.md,
   * "Quantum-safe encryption").
   */
  keykeeperKemPublicKey?: string | null;
};

export type MspInvite = {
  id: string;
  email: string;
  role: MspRole;
  /** The access a technician gets on joining. Only MSP admins see it. */
  access: TechnicianAccess | null;
  createdAt: string;
};

export type MspDetails = MspSummary & {
  /** A technician's own access; null for MSP admins. Older servers leave it out. */
  access?: TechnicianAccess | null;
  staff: MspStaffMember[];
  invites: MspInvite[];
  /** For a technician limited to chosen clients, just those. */
  clients: MspClient[];
  /**
   * Whether adding a client needs one of its own people named as its owner:
   * where plans are enforced. Older servers leave it out.
   */
  clientOwnerRequired?: boolean;
};

/**
 * Adding staff. Current servers always invite, so joining a staff is the
 * person's to accept; older ones added someone with an account at once.
 */
export type AddStaffResult =
  | { invited: false; email: string; role: MspRole }
  | {
      invited: true;
      inviteId: string;
      email: string;
      role: MspRole;
      inviteUrl: string;
      emailed: boolean;
    };

export type InvitationInfo = {
  mspName: string;
  role: MspRole;
  email: string;
  invitedBy: string;
  forYou: boolean;
};

export type ClientEnrollment = {
  token: string | null;
  createdAt: string | null;
  joins: number;
  /** Only accounts at these email domains may join with the command; none means anyone. */
  domains: string[];
  /** The command's join secret, encrypted with the organization's key. Older servers leave it out. */
  secret?: string | null;
  /**
   * How many people the organization removed since the token was made, who
   * may still have the command. Older servers leave it out.
   */
  removedSinceToken?: number;
  /**
   * What the organization does with the browsers' own card and address
   * autofill; while it's off, the command turns them off too. Older servers
   * leave it out. See DESIGN.md, "Addresses and cards".
   */
  browserAutofill?: "unchanged" | "off" | "offAndImport";
};

/**
 * What removing an MSP took out of a client besides its people, for the
 * client's owner to see. See DESIGN.md, "Offboarding".
 */
export type MspRemoval = {
  msp: { id: string; name: string };
  peopleRemoved: number;
  scriptTokensRevoked: { id: string; name: string; createdBy: string | null }[];
  provisioningTokenRevoked: { createdBy: string } | null;
  eventDestinationsDeleted: { id: string; name: string }[];
  staffSealsDeleted: number;
  /** The MSP's install command stopped working with it. */
  installCommandRemoved: boolean;
  /** The organization's single sign-on settings, for the owner to review. */
  singleSignOn: {
    enabled: boolean;
    updatedBy: string;
    /** Whether one of the MSP's people last changed them. */
    updatedByProvider: boolean;
    updatedAt: string;
  } | null;
};

/** One of the MSP's people in a client, and what they can do there. */
export type ClientMspStaff = {
  memberId: string;
  /** Their account, and the public key the server holds for it, for the fingerprint phrase. Older servers leave them out. */
  userId?: string;
  publicKey?: string | null;
  /** Keykeeper: their account's quantum-safe public key, which the client's key is wrapped to. */
  keykeeperKemPublicKey?: string | null;
  email: string;
  name: string | null;
  /** Upstream's membership type (0 owner, 1 admin, 2 user) and status (1 waiting for the key, 2 confirmed). */
  type?: number;
  status?: number;
  /** Older servers leave out the role, its permissions, and vault items. */
  role?: "owner" | "admin" | "custom" | "member";
  /** A custom role's permissions, by upstream's names (manageUsers and the rest). */
  permissions?: string[];
  /** Whether they see every vault item in the organization. */
  vaultItems?: boolean;
  /** Whether they make, see, and revoke the organization's script tokens. Older servers leave it out. */
  scriptAccess?: boolean;
};

export type ClientMsp = {
  msp: { id: string; name: string } | null;
  staff: ClientMspStaff[];
  /** Policies where the organization has its own setting rather than the MSP's default. Older servers leave it out. */
  ownPolicies?: { type: number; name: string }[];
};

/**
 * A policy: on or off, with its options as upstream stores them. One of the
 * MSP's defaults can be `required` for every client (DESIGN.md, "Required for
 * every client"): then `hadOwn` names the clients the caller reaches that had
 * their own setting when the requirement changed them. Older servers leave
 * both out.
 */
export type MspPolicy = {
  type: number;
  enabled: boolean;
  data: any;
  required?: boolean;
  hadOwn?: NamedClient[];
};

/**
 * The MSP's default policies, and for each client the caller reaches, the
 * policies where it has its own setting, and the required ones where it isn't
 * in step yet (it refused the requirement). `types` are the policies this
 * server offers, in order; `prerequisites`, the ones a policy needs on in the
 * same client, which a required policy keeps on.
 */
export type MspPolicies = {
  types: number[];
  defaults: MspPolicy[];
  prerequisites?: { type: number; needs: number[] }[];
  clients: { id: string; name: string; own: MspPolicy[]; notInStep?: MspPolicy[] }[];
};

type NamedClient = { id: string; name: string };

/**
 * What changing a default did: clients that changed, kept their own setting,
 * or refused it. After it stops being required, `hadOwn` names the clients
 * that had their own setting before it was.
 */
export type DefaultPolicyResult = {
  changed: NamedClient[];
  kept: NamedClient[];
  refused: (NamedClient & { error: string })[];
  hadOwn?: NamedClient[];
};

/**
 * For a client's Policies page: its MSP, the policies the MSP requires for
 * every client, which nobody changes there (`neededBy` names the required
 * policy one is needed by, when it isn't required itself), and the policies
 * where the organization has its own setting.
 */
export type ClientMspPolicies = {
  msp: { id: string; name: string } | null;
  required: { type: number; name: string; neededBy: string | null }[];
  own: { type: number; name: string }[];
};

/**
 * Item templates the MSP sends: the source item, and every client or chosen
 * ones. Copies and Templates collections cover the clients the caller reaches.
 * The server never sees what's in a template.
 */
export type MspTemplates = {
  templates: {
    templateId: string;
    sourceCipherId: string;
    allClients: boolean;
    clients: string[];
    createdAt: string;
  }[];
  copies: {
    organizationId: string;
    templateId: string;
    cipherId: string;
    sourceRevision: string;
  }[];
  /** Each client's Templates collection, or null before its first template. */
  collections: Record<string, string | null>;
};

export type TemplateCopy = { organizationId: string; cipherId: string; sourceRevision: string };

/** A membership waiting for its org key in an organization the caller can confirm in. */
export type PendingMember = {
  organizationId: string;
  memberId: string;
  userId: string;
  email: string;
  publicKey: string;
  /**
   * Keykeeper: their account's quantum-safe public key, which the
   * organization's key is wrapped to, and a join proof binds (DESIGN.md,
   * "Quantum-safe encryption").
   */
  keykeeperKemPublicKey?: string | null;
  /** Whether the organization confirms automatically, or wants an admin to approve. */
  autoConfirm: boolean;
  /**
   * Whether the organization requires two-step login and they haven't turned
   * it on, so confirming them fails until they do. Apps don't try, and say so.
   */
  needsTwoStep?: boolean;
  /** An MSP staff member's place in a client. */
  fromMsp?: boolean;
  /**
   * What lets an app let them in on its own without trusting the server: the
   * organization's sealed joining setting, and whatever vouches for the
   * person. Older servers leave these out, and then an admin approves. See
   * DESIGN.md, "Joins a hacked server can't forge".
   */
  joining?: { autoConfirm: boolean; domains: string[]; seal: string | null };
  inviteSeal?: string | null;
  staffSeal?: string | null;
  joinProof?: string | null;
  /** The install command's join secret, encrypted with the organization's key. */
  enrollmentSecret?: string | null;
  /**
   * Someone who joined a family with its invite link: the link's settings,
   * encrypted with the family's key, and the join's proof. Such a join is
   * let in on the link's terms only (family-link.ts).
   */
  familyLink?: { sealed: string | null; joinProof: string | null };
};

/**
 * An organization's joining setting with its seal, for each organization
 * where the person is an owner or admin, so their apps remember the newest
 * seal of each (DESIGN.md, "Joins a hacked server can't forge").
 */
export type OrganizationJoining = {
  organizationId: string;
  autoConfirm: boolean;
  domains: string[];
  seal: string | null;
  /** A family's invite link's settings, encrypted with the family's key, so the apps remember the newest. */
  familyLink?: string | null;
};

/** How people join an organization. See DESIGN.md, "Joining". */
export type Joining = { autoConfirm: boolean; inviteHours: number };

/** An organization's setting, where it comes from, and what its default would be. */
export type OrgJoining = Joining & {
  source: "own" | "msp" | "server";
  mspName?: string;
  default: Joining;
  /** The email domains and the seal over them with the setting. Older servers leave these out. */
  domains?: string[];
  seal?: string | null;
};

/** An MSP's default, and the clients with their own setting. */
export type MspJoining = {
  default: Joining;
  ownSettings: (Joining & { organizationId: string; name: string })[];
  /** For MSP admins: the clients that follow the default, with what's resealed when it changes. */
  following?: { organizationId: string; domains: string[]; seal: string | null }[];
};

/** A site fix: a site, how to recognize a field there, and which kind of value goes in it. See DESIGN.md, "Site fixes (opt-in)". */
export type SiteFixView = {
  host: string;
  field: { id: string; name: string; label: string };
  fill: "username" | "password" | "totp" | "never";
};

/** An MSP's site rules, and the fixes its staff shared. */
export type MspSiteFixes = {
  rules: (SiteFixView & { id: string; createdAt: string })[];
  shared: (SiteFixView & { id: string; reportedBy: string; reportedAt: string })[];
};

/** An organization that can't confirm the person until they turn on two-step login. */
export type TwoStepNeeded = { organizationId: string; name: string };

/**
 * Which nudge about two-step login the vault page shows: "setUp" for someone
 * with none at all, "stronger" for someone whose only second step is email
 * codes. See DESIGN.md, "A nudge for everyone else".
 */
export type TwoStepNudgeKind = "setUp" | "stronger";

/**
 * The server's answer: which nudge, if any (`nudge`, from servers that have
 * the second one), and `show`, the first nudge only, as clients from before
 * the second read it. No rule requires two-step login of whoever gets one.
 */
export type TwoStepNudge = { show: boolean; nudge?: string | null };

/**
 * A role the server joined someone to without asking them (a server that
 * sends no email), which two-step login for admins doesn't count until they
 * accept it. See DESIGN.md, "Two-step login for admins".
 */
export type UnacceptedRole = {
  organizationId: string;
  name: string;
  /** "member" where the organization requires it of everyone. Older servers never say so. */
  role: "owner" | "admin" | "custom" | "member";
  /**
   * Revoked until they accept it: they held the role before the organization
   * required two-step login for it. Accepting restores them. Older servers
   * leave it out.
   */
  revoked?: boolean;
};

/** A script token as its organization's admins see it (docs/script-access.md). */
export type ScriptTokenView = {
  id: string;
  organizationId: string;
  name: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  networks: string[];
  /** The token key, sealed with the organization key. */
  sealedKey: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  /**
   * Whoever made it no longer manages the organization, so it stopped
   * working. Older servers leave it out.
   */
  creatorLostAccess?: boolean;
  grants: {
    itemId: string;
    revision: string;
    sealedSpec: string;
    itemDeleted: boolean;
    upToDate: boolean;
  }[];
};

/** A grant as an app sends it: the copy, the item revision it was made from, and its sealed spec. */
export type ScriptGrantData = {
  itemId: string;
  copy: string;
  revision: string;
  sealedSpec: string;
};

export type NewScriptToken = {
  id: string;
  name: string;
  expiresAt: string;
  networks: string[];
  authHash: string;
  sealedKey: string;
  grants: ScriptGrantData[];
};

export type ScriptReadView = {
  itemId: string | null;
  at: string;
  ip: string;
  allowed: boolean;
  reason: string;
};

/** A grant whose copy is behind its item, with what an app needs to refresh it. */
export type StaleScriptGrant = {
  organizationId: string;
  tokenId: string;
  itemId: string;
  revision: string;
  sealedKey: string;
  sealedSpec: string;
};

/**
 * An organization's provisioning from Microsoft Entra ID (SCIM), as its
 * Provisioning page shows it. See DESIGN.md, "Provisioning from Entra ID".
 */
export type ProvisioningView = {
  /** The Tenant URL to paste into Entra. */
  scimUrl: string;
  token: {
    createdAt: string;
    createdBy: string;
    lastUsedAt: string | null;
    lastUsedIp: string | null;
    /** Whoever made it no longer manages the organization, so it stopped working. */
    creatorLostAccess?: boolean;
  } | null;
  /** Only in the answer that made a token: the token itself, shown once. */
  newToken?: string;
  /** Members the directory knows, and how many of them it invited. */
  people: number;
  provisioned: number;
  groups: number;
  groupsEnabled: boolean;
  mailEnabled: boolean;
  /** People the directory invited whom nothing vouches for yet. */
  waiting: { memberId: string; email: string; userName: string; joined: boolean }[];
  /** People the directory turned off whom provisioning never changes. */
  turnedOff: { memberId: string; email: string; role: string; at: string }[];
};

/**
 * An organization's single sign-on with Microsoft Entra ID, as its Single
 * sign-on page shows it. The client secret never comes back: only when it was
 * saved. See DESIGN.md, "Sign in with Microsoft Entra ID".
 */
export type SsoView = {
  enabled: boolean;
  identifier: string | null;
  tenantId: string | null;
  clientId: string | null;
  secretSavedAt: string | null;
  /** False when the server can't open the saved secret (its keys changed); null with none saved. */
  secretReadable: boolean | null;
  updatedBy: string | null;
  updatedAt: string | null;
  /** The redirect URI to paste into the app registration in Entra. */
  callbackUrl: string;
  /** A link that starts the organization's sign-in. */
  signInUrl: string | null;
  requireSso: boolean;
  singleOrg: boolean;
  domains: SsoDomainView[];
  links: {
    userId: string;
    memberId: string | null;
    email: string;
    linkedAt: string;
    lastUsedAt: string | null;
  }[];
  /**
   * Members "Require single sign-on" covers (or would) who aren't linked yet.
   * With it on, their next password sign-in, after two-step login, asks them
   * to link their Microsoft account before anything else.
   */
  unlinked: { memberId: string; userId: string; email: string; name: string | null }[];
  /** Only in the answer to a domain check: whether the record was there. */
  check?: { domain: string; found: boolean };
  /** Only in the answer to replacing API keys: how many were replaced. */
  apiKeysReplaced?: number;
};

export type SsoDomainView = {
  id: string;
  domain: string;
  /** The TXT record's name: the domain itself. */
  txtName: string;
  txtValue: string;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  /** Another organization verified it first. */
  verifiedElsewhere: boolean;
};

/** What the Single sign-on page saves. A blank secret keeps the saved one. */
export type SsoSettings = {
  enabled: boolean;
  identifier: string;
  tenantId: string;
  clientId: string;
  clientSecret: string | null;
};

/**
 * The type number of the MSP default that isn't an upstream policy: two-step
 * login for each client's admins. Never an upstream policy type: upstream's
 * apps refuse every policy when one has a type they don't know. See DESIGN.md,
 * "Two-step login for admins".
 */
export const KEYKEEPER_ADMIN_TWO_STEP_POLICY = 1000;

/**
 * The type number of the MSP default "Turn off assisted password change",
 * which isn't an upstream policy either: on, a client turns it off for its
 * items. See DESIGN.md, "Assisted password change", "Organizations".
 */
export const KEYKEEPER_PASSWORD_CHANGE_OFF_POLICY = 1001;

/**
 * The type number of the MSP default "Members' own passwords": whether each
 * client's owners and admins see how many of its members' own passwords are
 * weak, reused, or exposed. Not an upstream policy either. See DESIGN.md,
 * "Members' own passwords".
 */
export const KEYKEEPER_MEMBER_HEALTH_POLICY = 1002;

/** An organization's "Members' own passwords", as its Settings page shows it. */
export type OrgMemberHealthSetting = {
  enabled: boolean;
  /** The MSP that manages the organization, if one does. */
  msp: { id: string; name: string } | null;
  /** The MSP requires it for every client, so it can't be changed here. */
  requiredByMsp: boolean;
};

/**
 * An organization's "Browser extensions on computers", as its Settings page
 * shows it: whether its people's desktop apps report the browser extensions
 * on their computers. On by default for a business and an MSP's client. See
 * DESIGN.md, "Browser extension management".
 */
export type OrgExtensionInventorySetting = {
  enabled: boolean;
  /** The MSP that manages the organization, if one does. */
  msp: { id: string; name: string } | null;
};

/**
 * The type number of the MSP default "Turn off the browsers' card and
 * address autofill", which isn't an upstream policy either: on, a client
 * turns off Chrome's, Edge's, and Firefox's own card and address autofill,
 * with one option, `{ offer: true }`, to offer bringing them into PassBundle.
 * 1002 is "Members' own passwords". See DESIGN.md, "Addresses and cards".
 */
export const KEYKEEPER_BROWSER_AUTOFILL_OFF_POLICY = 1003;

/**
 * The type number of the MSP default "Ask again before a passkey sign-in", which isn't an upstream
 * policy either: on, a client's people confirm it's them before signing in with a passkey, with
 * one option, `{ sites: [...] }`, the sites it covers (none: every site). See DESIGN.md, "Asking
 * again before a passkey sign-in (D38)".
 */
export const KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY = 1004;

/** Someone two-step login for admins covers who hasn't set up a method that counts. */
export type TwoStepNotSetUp = {
  /** Their membership, in an organization's list. */
  id?: string;
  userId: string;
  email: string;
  name: string | null;
  /**
   * "owner", "admin", "custom", or "member" (anyone else, where the
   * organization requires it of everyone) in an organization; "admin" or
   * "technician" on an MSP's staff.
   */
  role: string | null;
  /** The membership came through the MSP. */
  fromMsp?: boolean;
  /** Linked to this organization's single sign-on, which covers them there. */
  singleSignOn?: boolean;
};

/** An organization's two-step login for admins, as its Settings page shows it. */
/**
 * Keykeeper: whether an organization allows assisted password change on its
 * items (DESIGN.md, "Assisted password change", "Organizations").
 */
export type OrgPasswordChange = {
  allowed: boolean;
  /** The MSP that manages the organization, if one does. */
  msp: { id: string; name: string } | null;
  /** The MSP requires its setting for every client, so it can't be changed here. */
  requiredByMsp: boolean;
};

/**
 * Keykeeper: what an organization does with the browsers' own card and
 * address autofill (DESIGN.md, "Addresses and cards").
 */
export type OrgBrowserAutofill = {
  mode: "unchanged" | "off" | "offAndImport";
  /** The MSP that manages the organization, if one does. */
  msp: { id: string; name: string } | null;
  /** The MSP requires its setting for every client, so it can't be changed here. */
  requiredByMsp: boolean;
};

export type OrgAdminTwoStep = {
  required: boolean;
  /**
   * Everyone else too (DESIGN.md, "Two-step login for everyone"); only with
   * `required`. Older servers leave it out.
   */
  everyone?: boolean;
  /** The MSP that manages the organization, if one does. */
  msp: { id: string; name: string } | null;
  /** The MSP requires it for every client, so it can't be changed here. Older servers leave it out. */
  requiredByMsp?: boolean;
  /** Who it covers (or would) without a method that counts. */
  notSetUp: TwoStepNotSetUp[];
  /**
   * The organization's other members without a method that counts: who
   * requiring it of everyone covers, or would. Older servers leave it out.
   */
  membersNotSetUp?: TwoStepNotSetUp[];
};

/** An MSP's two-step login: for its staff, and each client's own admins. */
export type MspTwoStep = {
  staffRequired: boolean;
  staffNotSetUp: TwoStepNotSetUp[];
  clients: {
    id: string;
    name: string;
    required: boolean;
    /** The client requires it of everyone. Older servers leave it out. */
    everyone?: boolean;
    notSetUp: TwoStepNotSetUp[];
    /** Its other members without one, where it requires it of everyone. */
    membersNotSetUp?: TwoStepNotSetUp[];
  }[];
};

/**
 * The person's proof for a sensitive change (DESIGN.md, "Confirming sensitive
 * changes"), as upstream's SecretVerificationRequest carries it: their master
 * password's server-side hash, or a one-time code emailed to an account
 * without a master password. The server asks for it to make a provisioning
 * token, save single sign-on settings, add or change an event destination or
 * make its signing secret, make a script token or add to one, and turn
 * two-step login for admins, or for an MSP's staff, on or off.
 */
export type ChangeVerification = { masterPasswordHash?: string; otp?: string };

/**
 * A code an MSP admin made for an organization's owner to join it to the MSP
 * (DESIGN.md, "An organization that already uses PassBundle"). The code
 * itself comes only once, in the answer to making it.
 */
export type MspLinkCode = {
  id: string;
  /** Who it's for, as the admin said. */
  label: string | null;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  /** Only when it's made: in groups of four, with dashes. */
  code?: string;
};

/** Someone of the MSP's who joins, as what: "owner", "admin", "custom", or "custom items". */
export type LinkPerson = { email: string; name: string | null; role?: string };

/** What a code would do for an organization, before anything changes. */
export type LinkPreview = {
  msp: { id: string; name: string };
  /** Its MSP now, which a move takes out first; null when it has none. */
  current: { id: string; name: string } | null;
  adding: LinkPerson[];
  /** People of the MSP's the organization removed or revoked itself: they stay out. */
  stayingOut: LinkPerson[];
};

/** What joining did: the MSP, how many of its people were added, and, for a move, what went with the old one. */
export type LinkResult = {
  msp: { id: string; name: string };
  added: number;
  moved: MspRemoval | null;
};
