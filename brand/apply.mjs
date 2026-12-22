#!/usr/bin/env node
// Applies the brand in brand/brand.json to this working tree before a build,
// and reverts it afterwards. Upstream files stay untouched in git, so merges
// from bitwarden/clients never conflict with branding.
//
//   node brand/apply.mjs            apply
//   node brand/apply.mjs --revert   restore every file apply touched
//
// Apply refuses to run over uncommitted changes in apps/ or libs/, because
// revert restores files from git. It fails loudly when an upstream file no
// longer looks the way this script expects.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRAND = JSON.parse(fs.readFileSync(path.join(ROOT, "brand/brand.json"), "utf8"));
const GEN = path.join(ROOT, "brand/assets/generated");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
// Kept inside .git so it never shows up as a change and needs no .gitignore entry.
const STATE = path.resolve(
  ROOT,
  git("rev-parse", "--git-dir").trim(),
  "keykeeper-brand-applied.json",
);
const abs = (rel) => path.join(ROOT, rel);
const read = (rel) => fs.readFileSync(abs(rel), "utf8");

function fail(message) {
  console.error(`brand: ${message}`);
  process.exit(1);
}

const touched = new Set();
function write(rel, content) {
  fs.writeFileSync(abs(rel), content);
  touched.add(rel);
}
function copyInto(fromAbs, rel) {
  if (!fs.existsSync(abs(rel))) {
    fail(`${rel} does not exist upstream anymore. Update brand/apply.mjs.`);
  }
  fs.copyFileSync(fromAbs, abs(rel));
  touched.add(rel);
}
// A file of ours where upstream has none; revert deletes it again.
function addFile(fromAbs, rel) {
  if (fs.existsSync(abs(rel))) {
    fail(`${rel} exists upstream now. Update brand/apply.mjs.`);
  }
  fs.copyFileSync(fromAbs, abs(rel));
  touched.add(rel);
}
function replaceAnchored(rel, pattern, replacement) {
  const source = read(rel);
  if (!pattern.test(source)) {
    fail(
      `expected pattern not found in ${rel}: ${pattern}. Upstream changed. Update brand/apply.mjs.`,
    );
  }
  write(rel, source.replace(pattern, replacement));
}

// A brand scale like upstream's (050 lightest to 950 darkest, 700 is the base
// color), mixed toward white and black in sRGB.
function brandPalette(baseHex) {
  const n = parseInt(baseHex.slice(1), 16);
  const base = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mix = (to, t) => base.map((v, i) => Math.round(v + (to[i] - v) * t));
  const white = [255, 255, 255];
  const black = [0, 0, 0];
  return {
    "050": mix(white, 0.94),
    100: mix(white, 0.87),
    200: mix(white, 0.74),
    300: mix(white, 0.56),
    400: mix(white, 0.4),
    500: mix(white, 0.24),
    600: mix(white, 0.12),
    700: base,
    800: mix(black, 0.22),
    900: mix(black, 0.42),
    950: mix(black, 0.58),
  };
}

// GPLv3 section 5(d) requires keeping the original copyright notice in the UI.
const COPYRIGHT_TOKEN = "\u0000COPYRIGHT\u0000";
const vaultHost = new URL(BRAND.urls.webVault).host;
// An address on upstream's domains, replaced whole, so nothing of ours is
// glued onto what's left of upstream's (a subdomain once turned
// "https://docs.bitwarden.com" into "https://docs.https://passbundle.com").
// Its vault becomes ours, its site and other subdomains (docs, help) our
// website and help, and a bare domain in a sentence our domain.
function brandAddress(scheme, subdomains) {
  const sub = subdomains.toLowerCase();
  if (sub === "vault.") return `${scheme}${vaultHost}`;
  if (!scheme) return BRAND.domain;
  return sub === "" || sub === "www." ? BRAND.urls.website : BRAND.urls.help;
}
// A help page's address: our help site and its page, with the page's name
// (its slug) as upstream's links have it.
const helpPage = new RegExp(`(?<=${escapeRegExp(BRAND.urls.help)}/)[\\w-]+`, "g");
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
// Upstream's help pages named after itself ("create-bitwarden-account") get
// our name in theirs instead (create-passbundle-account), so no address in
// the product names upstream; the rest keep upstream's names, for our help
// site to use.
function brandHelpPages(text) {
  return text.replace(helpPage, (slug) => slug.replace(/bitwarden/gi, BRAND.name.toLowerCase()));
}

function brandText(text) {
  return brandHelpPages(
    text
      .replaceAll("Bitwarden Inc.", COPYRIGHT_TOKEN)
      // Example email addresses, such as user@bitwarden.com, in any script.
      .replace(/@bitwarden\.(com|eu)\b/g, `@${BRAND.domain}`)
      .replace(
        /(?<![\w.@-])(https?:\/\/)?((?:[\w-]+\.)*)bitwarden\.(?:com|eu)\b/g,
        (_, scheme, subdomains) => brandAddress(scheme ?? "", subdomains),
      )
      // Example hosts named after upstream, such as https://bitwarden.company.com.
      .replace(/(?<=:\/\/)bitwarden(?=\.[a-z])/g, BRAND.name.toLowerCase())
      .replace(/\bBitwarden\b/g, BRAND.name)
      .replaceAll(COPYRIGHT_TOKEN, `Bitwarden Inc. and ${BRAND.name} contributors`),
  );
}

// Translations also name upstream in lower case ("the emails bitwarden
// sends", and one language's app name); in prose only, never in an address.
function brandMessage(text) {
  return brandText(text).replace(/(?<![\w@./:-])bitwarden(?![\w@/-])/g, BRAND.name);
}

// The extension's identity (brand.json "extension"). Chromium derives an
// extension's ID from the public key in its manifest, so every build loaded
// unpacked (CI's, the e2e tests', the test Mac's) gets the same ID on Chrome
// and Edge; the private half (kept outside the repos) packs a .crx with that
// ID. The web vault's connector pages answer that extension, and the server
// lets it frame them (DESIGN.md, "Connector pages"). A store gives its copy an
// ID of its own (the store packages carry no key): edgeStoreId and
// chromeStoreId, "" until the store assigns one, are answered too (DESIGN.md,
// "The extension in the stores"). Firefox Add-ons keeps our add-on ID.
function extensionIdentity() {
  const ext = BRAND.extension;
  if (
    typeof ext?.chromiumKey !== "string" ||
    typeof ext?.chromiumId !== "string" ||
    typeof ext?.firefoxId !== "string" ||
    typeof ext?.edgeStoreId !== "string" ||
    typeof ext?.chromeStoreId !== "string"
  ) {
    fail(
      'brand.json needs "extension": { "chromiumKey", "chromiumId", "firefoxId", "edgeStoreId", "chromeStoreId" }.',
    );
  }
  for (const key of ["edgeStoreId", "chromeStoreId"]) {
    if (ext[key] !== "" && (!/^[a-p]{32}$/.test(ext[key]) || ext[key] === ext.chromiumId)) {
      fail(
        `brand.json: extension.${key} should be "" until the store assigns an ID, then that ID (32 letters a to p), not chromiumId.`,
      );
    }
  }
  const derived = createHash("sha256")
    .update(Buffer.from(ext.chromiumKey, "base64"))
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
  if (derived !== ext.chromiumId) {
    fail(`brand.json: extension.chromiumKey gives the ID ${derived}, not ${ext.chromiumId}.`);
  }
  if (!/^[a-z0-9][a-z0-9.-]*@[a-z0-9][a-z0-9.-]*\.[a-z]+$/.test(ext.firefoxId)) {
    fail('brand.json: extension.firefoxId should look like "extension@example.com".');
  }
  return ext;
}

// What the extension may send off the device, in Firefox's words
// (browser_specific_settings.gecko.data_collection_permissions), which Firefox
// shows before it installs the extension. It goes to the server the person
// signs in to, and the vault's part only encrypted (a breach check sends five
// characters of a password's hash to Have I Been Pwned): the account's
// email, name, and sign-in (authenticationInfo, personallyIdentifyingInfo);
// the items saved, cards among them (financialAndPaymentInfo); the sites of
// saved logins, when it asks the server for their icons; and, when the person
// turns on site fixes or sends a problem report, a site's host and its
// fields' names and labels (browsingActivity, websiteContent). Firefox lets a
// required entry be turned off only by not installing; an optional one would
// need the extension to ask Firefox before sending. DESIGN.md, "The extension
// in the stores".
const FIREFOX_DATA_COLLECTION = {
  required: [
    "authenticationInfo",
    "personallyIdentifyingInfo",
    "financialAndPaymentInfo",
    "browsingActivity",
    "websiteContent",
  ],
};

// After branding, no web address may sit glued to the end of a word, a dot,
// or an "@": that's a rewrite gone wrong, like the one above.
function checkAddresses() {
  const glued = /[\w.@-]https?:\/\//g;
  const found = [];
  for (const rel of touched) {
    if (!/\.(json|html|ejs|ts|css|scss)$/.test(rel)) continue;
    const text = read(rel);
    for (const m of text.matchAll(glued)) {
      found.push(`${rel}: ...${text.slice(Math.max(0, m.index - 30), m.index + 40)}...`);
    }
  }
  if (found.length) {
    fail(`a web address was glued onto other text:\n${found.slice(0, 20).join("\n")}`);
  }
}

// After branding, no help page's address may name upstream: its page names
// get ours (brandHelpPages).
function checkHelpPages() {
  const found = [];
  for (const rel of touched) {
    if (!/\.(json|html|ejs|ts)$/.test(rel)) continue;
    for (const [slug] of read(rel).matchAll(helpPage)) {
      if (/bitwarden/i.test(slug)) found.push(`${rel}: ${BRAND.urls.help}/${slug}`);
    }
  }
  if (found.length) {
    fail(`a help page's address still names upstream:\n${found.slice(0, 20).join("\n")}`);
  }
}

function trackedFiles(...pathspecs) {
  return git("ls-files", "--", ...pathspecs, ":!:bitwarden_license/**")
    .split("\n")
    .filter(Boolean);
}

function revert() {
  if (!fs.existsSync(STATE)) {
    console.log("brand: nothing to revert");
    return;
  }
  const files = JSON.parse(fs.readFileSync(STATE, "utf8"));
  // Files we added aren't in git: delete those, restore the rest.
  const tracked = new Set();
  for (let i = 0; i < files.length; i += 200) {
    for (const f of git("ls-files", "--", ...files.slice(i, i + 200)).split("\n")) {
      if (f) tracked.add(f);
    }
  }
  const restore = files.filter((f) => tracked.has(f));
  for (const f of files.filter((f) => !tracked.has(f))) fs.rmSync(abs(f), { force: true });
  for (let i = 0; i < restore.length; i += 200) {
    git("checkout", "--", ...restore.slice(i, i + 200));
  }
  fs.rmSync(STATE);
  console.log(`brand: reverted ${files.length} files`);
}

function apply() {
  if (fs.existsSync(STATE)) {
    fail("branding is already applied. Run with --revert first.");
  }
  const dirty = git("status", "--porcelain", "--untracked-files=no", "--", "apps", "libs").trim();
  if (dirty) {
    fail("apps/ or libs/ has uncommitted changes. Commit or stash them first.");
  }
  // Record progress as we go, so a failure halfway can still be reverted.
  process.on("exit", () => {
    if (touched.size) fs.writeFileSync(STATE, JSON.stringify([...touched].sort(), null, 2));
  });

  // 1. Translations, in every language.
  const locales = trackedFiles(
    "apps/browser/src/_locales/*/messages.json",
    "apps/web/src/locales/*/messages.json",
    "apps/desktop/src/locales/*/messages.json",
    "apps/cli/src/locales/*/messages.json",
  );
  if (locales.length < 150) fail(`found only ${locales.length} locale files. Upstream moved them?`);
  // A language that inflects the name ("Bitwardenu", "Bitwardenin") would
  // keep upstream's name in the ending, or get ours with a foreign one: that
  // message is English instead, like a message nobody translated. An ending
  // in another script (Korean particles) follows our name as it did theirs.
  const english = new Map();
  const englishFor = (rel) => {
    const enRel = rel.replace(/\/[^/]+\/messages\.json$/, "/en/messages.json");
    if (!english.has(enRel)) english.set(enRel, JSON.parse(read(enRel).replace(/^﻿/, "")));
    return english.get(enRel);
  };
  let inflected = 0;
  for (const rel of locales) {
    if (/\/en\/messages\.json$/.test(rel)) englishFor(rel);
  }
  for (const rel of locales) {
    const data = JSON.parse(read(rel).replace(/^﻿/, ""));
    const en = /\/en\/messages\.json$/.test(rel) ? null : englishFor(rel);
    for (const [key, entry] of Object.entries(data)) {
      if (typeof entry?.message !== "string") continue;
      if (en && /bitwarden(?=[a-z\u00c0-\u024f])/i.test(entry.message)) {
        inflected++;
        if (typeof en[key]?.message !== "string") {
          // No app shows a message English doesn't have.
          delete data[key];
          continue;
        }
        entry.message = en[key].message;
      }
      entry.message = brandMessage(entry.message).replace(/\bBitwarden(?=\p{L})/gu, BRAND.name);
    }
    write(rel, JSON.stringify(data, null, 2) + "\n");
  }
  if (inflected < 100)
    fail(`found only ${inflected} inflected names. Upstream's translations changed?`);

  // 1b. Keykeeper's own strings, added to every app's English translations.
  //     Other languages fall back to English until they are translated.
  const ownMessages = JSON.parse(
    fs.readFileSync(path.join(ROOT, "brand/messages.en.json"), "utf8"),
  );
  // The Windows install script's file name, for the MSP console's install
  // command. It carries the product name, so it comes from brand.json.
  if (typeof BRAND.installScript !== "string" || !/^[\w-]+\.ps1$/.test(BRAND.installScript)) {
    fail(
      'brand.json needs "installScript", the install script\'s file name, such as "Install-Example.ps1".',
    );
  }
  ownMessages.keykeeperInstallScript = { message: BRAND.installScript };
  // The Mac and Linux script, and the Mac profile it's used with, carry it too.
  if (
    typeof BRAND.installScriptMacLinux !== "string" ||
    !/^[\w-]+\.sh$/.test(BRAND.installScriptMacLinux)
  ) {
    fail(
      'brand.json needs "installScriptMacLinux", the Mac and Linux install script\'s file name, such as "install-example.sh".',
    );
  }
  if (typeof BRAND.macProfile !== "string" || !/^[\w-]+\.mobileconfig$/.test(BRAND.macProfile)) {
    fail(
      'brand.json needs "macProfile", the Mac configuration profile\'s file name, such as "Example.mobileconfig".',
    );
  }
  ownMessages.keykeeperInstallScriptMacLinux = { message: BRAND.installScriptMacLinux };
  ownMessages.keykeeperMacProfile = { message: BRAND.macProfile };
  // The website's Pricing page, where a plan's sentence ("Attaching files is
  // part of Premium.") sends a person to see what each plan has.
  if (typeof BRAND.urls?.website !== "string" || !/^https:\/\/[^\s/]+$/.test(BRAND.urls.website)) {
    fail('brand.json needs "urls.website", the website\'s address, such as "https://example.com".');
  }
  ownMessages.keykeeperPricingPage = { message: `${BRAND.urls.website}/pricing/` };
  // The product's name, for our own pages, which never type it themselves.
  ownMessages.keykeeperProductName = { message: BRAND.name };
  // The website's Contact page, where a person asks for an account while the
  // service isn't taking new ones ("Ask for one").
  if (typeof BRAND.urls?.website !== "string" || !/^https:\/\/[^\s/]+$/.test(BRAND.urls.website)) {
    fail('brand.json needs "urls.website", the website\'s address, such as "https://example.com".');
  }
  ownMessages.keykeeperContactPage = { message: `${BRAND.urls.website}/contact/` };
  // The website's Download page, where a family's printed sheet sends people
  // for the apps.
  ownMessages.keykeeperDownloadPage = { message: `${BRAND.urls.website}/download/` };
  // The website's rollout guides, which the Rollout pages link: an MSP's, and
  // a company's running its own (DESIGN.md, "Rollout").
  ownMessages.keykeeperMspRolloutGuide = { message: `${BRAND.urls.website}/msp/rollout/` };
  ownMessages.keykeeperBusinessRolloutGuide = { message: `${BRAND.urls.website}/business/rollout/` };
  for (const rel of trackedFiles(
    "apps/browser/src/_locales/en/messages.json",
    "apps/web/src/locales/en/messages.json",
    "apps/desktop/src/locales/en/messages.json",
  )) {
    const data = JSON.parse(read(rel).replace(/^\uFEFF/, ""));
    for (const [key, value] of Object.entries(ownMessages)) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        fail(`${rel} already has a "${key}" message. Rename ours.`);
      }
      data[key] = value;
    }
    write(rel, JSON.stringify(data, null, 2) + "\n");
  }

  // 1c. Upstream's English strings in our words (brand/wording.en.json): one
  //     word, folder, for every place an item lives, and no "vault" except
  //     where it means the whole encrypted store. Only the message changes;
  //     placeholders stay upstream's. A key no app has fails, so an upstream
  //     rename is noticed. See DESIGN.md, "Folders and permissions".
  const wording = JSON.parse(fs.readFileSync(path.join(ROOT, "brand/wording.en.json"), "utf8"));
  const wordingApps = {
    web: "apps/web/src/locales/en/messages.json",
    browser: "apps/browser/src/_locales/en/messages.json",
  };
  const wordingFiles = Object.fromEntries(
    Object.entries(wordingApps).map(([app, rel]) => [app, JSON.parse(read(rel).replace(/^﻿/, ""))]),
  );
  const reworded = new Set();
  // "{brand}" in a message is the product's name from brand.json.
  const reword = (app, key, value) => {
    if (typeof value?.message !== "string" || /Bitwarden/.test(value.message)) {
      fail(`brand/wording.en.json: "${key}" needs a message, without upstream's name.`);
    }
    const entry = wordingFiles[app][key];
    if (entry) {
      entry.message = value.message.replaceAll("{brand}", BRAND.name);
      reworded.add(key);
    }
  };
  for (const [key, value] of Object.entries(wording.all ?? {})) {
    for (const app of Object.keys(wordingApps)) reword(app, key, value);
  }
  for (const app of Object.keys(wordingApps)) {
    for (const [key, value] of Object.entries(wording[app] ?? {})) reword(app, key, value);
  }
  const unknown = [
    ...Object.keys(wording.all ?? {}),
    ...Object.keys(wordingApps).flatMap((app) => Object.keys(wording[app] ?? {})),
  ].filter((key) => !reworded.has(key));
  if (unknown.length) {
    fail(`brand/wording.en.json: no app has ${unknown.join(", ")}. Upstream renamed them?`);
  }
  for (const [app, rel] of Object.entries(wordingApps)) {
    write(rel, JSON.stringify(wordingFiles[app], null, 2) + "\n");
  }

  // 2. Hard-coded text in HTML templates.
  let templates = 0;
  for (const rel of trackedFiles("apps/**/*.html", "apps/**/*.ejs", "libs/**/*.html")) {
    const source = read(rel);
    const branded = brandText(source);
    if (branded !== source) {
      write(rel, branded);
      templates++;
    }
  }

  // 3. Logos used by the shared component library.
  const themedWordmark = fs.readFileSync(path.join(GEN, "wordmark-themed.svg"), "utf8");
  const themedMark = fs.readFileSync(path.join(GEN, "mark-themed.svg"), "utf8");
  replaceAnchored(
    "libs/assets/src/svg/svgs/bitwarden-logo.icon.ts",
    /export const BitwardenLogo = svg`[\s\S]*?`;/,
    `export const BitwardenLogo = svg\`${themedWordmark}\`;`,
  );
  replaceAnchored(
    "libs/assets/src/svg/svgs/shield.ts",
    /const BitwardenShield = svg`[\s\S]*?`;/,
    `const BitwardenShield = svg\`${themedMark}\`;`,
  );
  // Every product's corner logo is the one-line wordmark: the product's name
  // stays in the logo link's label and the product switcher.
  const svgModules = [
    ["password-manager.ts", "const PasswordManagerLogo", "logo-nav.svg"],
    ["admin-console.ts", "const AdminConsoleLogo", "logo-nav.svg"],
    ["provider-portal.ts", "const ProviderPortalLogo", "logo-nav.svg"],
    ["secrets-manager.ts", "const SecretsManagerLogo", "logo-nav.svg"],
    ["bitwarden-icon.ts", "export const BitwardenIcon", "icon-square.svg"],
  ];
  for (const [file, declaration, asset] of svgModules) {
    const markup = fs.readFileSync(path.join(GEN, asset), "utf8");
    replaceAnchored(
      `libs/assets/src/svg/svgs/${file}`,
      new RegExp(`${declaration} = svg\`[\\s\\S]*?\`;`),
      `${declaration} = svg\`${markup}\`;`,
    );
  }

  // 3b. Illustrations and tab icons: ours, drawn from the logo's shapes
  //     (brand/artwork/draw.mjs), replace each upstream drawing by its name.
  const artDir = path.join(ROOT, "brand/artwork");
  const svgDir = "libs/assets/src/svg/svgs";
  const drawings = new Map(
    fs
      .readdirSync(artDir)
      .filter((f) => f.endsWith(".svg"))
      .map((f) => [f.slice(0, -4), fs.readFileSync(path.join(artDir, f), "utf8").trim()]),
  );
  if (drawings.size < 50) fail(`only ${drawings.size} drawings in brand/artwork. Run draw.mjs.`);
  const placed = new Set();
  for (const file of fs.readdirSync(abs(svgDir)).filter((f) => f.endsWith(".ts"))) {
    const rel = `${svgDir}/${file}`;
    let source = read(rel);
    let changed = false;
    source = source.replace(
      /((?:export )?const (\w+) = svg`)[\s\S]*?(`;)/g,
      (all, head, symbol, tail) => {
        const drawing = drawings.get(symbol);
        if (!drawing) return all;
        placed.add(symbol);
        changed = true;
        return `${head}\n${drawing}\n${tail}`;
      },
    );
    if (changed) write(rel, source);
  }
  const missing = [...drawings.keys()].filter((symbol) => !placed.has(symbol));
  if (missing.length) fail(`no upstream drawing named ${missing.join(", ")}. Upstream renamed it?`);

  // 4. Cloud regions: ours replace Bitwarden's US, EU, and Gov clouds.
  const u = BRAND.urls;
  replaceAnchored(
    "libs/common/src/platform/services/default-environment.service.ts",
    /export const PRODUCTION_REGIONS: RegionConfig\[\] = \[[\s\S]*?\n\];/,
    `export const PRODUCTION_REGIONS: RegionConfig[] = [
  {
    key: Region.US,
    domain: ${JSON.stringify(BRAND.domain)},
    urls: {
      base: null,
      api: ${JSON.stringify(u.api)},
      identity: ${JSON.stringify(u.identity)},
      icons: ${JSON.stringify(u.icons)},
      webVault: ${JSON.stringify(u.webVault)},
      notifications: ${JSON.stringify(u.notifications)},
      events: ${JSON.stringify(u.events)},
      scim: ${JSON.stringify(u.scim)},
      send: ${JSON.stringify(u.send)},
    },
  },
];`,
  );

  // 5. Browser extension manifests and icons. Native messaging, which talks
  //    to the desktop agent, is a required permission rather than upstream's
  //    optional one, so biometric unlock needs no extra prompt or reload
  //    (DESIGN.md, "Biometric unlock"). So is the privacy API, so an
  //    organization's setting for the browser's own card and address
  //    autofill holds without anyone clicking (DESIGN.md, "Addresses and
  //    cards"). The extension's IDs are ours: the
  //    Chromium key fixes its ID on Chrome and Edge, and Firefox gets our
  //    add-on ID instead of upstream's.
  const extension = extensionIdentity();
  const REQUIRED_PERMISSIONS = ["nativeMessaging", "privacy"];
  for (const rel of ["apps/browser/src/manifest.json", "apps/browser/src/manifest.v3.json"]) {
    const manifest = JSON.parse(read(rel));
    if (manifest.author !== "Bitwarden Inc.") fail(`unexpected author in ${rel}`);
    manifest.author = BRAND.company;
    for (const [key, list] of Object.entries(manifest)) {
      if (/^(__\w+__)?optional_permissions$/.test(key) && Array.isArray(list)) {
        // Firefox's privacy API has no card or address switches, so it stays
        // optional there, as upstream has it.
        const moved = key.startsWith("__firefox__")
          ? REQUIRED_PERMISSIONS.filter((p) => p !== "privacy")
          : REQUIRED_PERMISSIONS;
        manifest[key] = list.filter((p) => !moved.includes(p));
        const required = key.replace("optional_", "");
        // Firefox's own list, where there is one; otherwise the shared list.
        const target = Array.isArray(manifest[required]) ? required : "permissions";
        for (const permission of moved) {
          if (list.includes(permission) && !manifest[target].includes(permission)) {
            manifest[target].push(permission);
          }
        }
      }
    }
    // The side panel is only for upstream's autofill developer tools, which a
    // released build never has (devFlagEnabled, fillAssistDevTools), and the
    // stores take no permission an extension doesn't use. Without it the
    // extension finds no side panel API and leaves it alone (browser-api.ts).
    if (Array.isArray(manifest.permissions)) {
      manifest.permissions = manifest.permissions.filter((p) => p !== "sidePanel");
    }
    delete manifest.__chrome__side_panel;
    const branded = JSON.parse(brandText(JSON.stringify(manifest, null, 2)));
    const gecko = branded.__firefox__browser_specific_settings?.gecko;
    if (typeof gecko?.id !== "string") fail(`${rel} has no Firefox add-on ID anymore.`);
    gecko.id = extension.firefoxId;
    // Firefox Add-ons signs a new add-on only if its manifest says what it
    // may send off the device, and ours is new (our add-on ID). Firefox asks
    // for it at install from version 140, the oldest it may install on.
    if (gecko.data_collection_permissions !== undefined) {
      fail(`${rel} has upstream's own data_collection_permissions now: compare them with ours.`);
    }
    gecko.data_collection_permissions = FIREFOX_DATA_COLLECTION;
    if (!(Number(String(gecko.strict_min_version ?? "0").split(".")[0]) >= 140)) {
      gecko.strict_min_version = "140.0";
    }
    branded.__chrome__key = extension.chromiumKey;
    branded.__edge__key = extension.chromiumKey;
    write(rel, JSON.stringify(branded, null, 2) + "\n");
  }

  // 5b. The desktop agent's native-messaging host. Upstream's name would
  //     reach upstream's desktop app, if one is installed.
  if (
    typeof BRAND.nativeMessagingHost !== "string" ||
    !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(BRAND.nativeMessagingHost)
  ) {
    fail('brand.json needs "nativeMessagingHost", such as "com.example.agent".');
  }
  for (const rel of [
    "apps/browser/src/background/nativeMessaging.background.ts",
    "apps/browser/src/platform/ipc/transports/desktop-ipc.transport.ts",
  ]) {
    replaceAnchored(
      rel,
      /connectNative\("com\.8bit\.bitwarden"\)/,
      `connectNative(${JSON.stringify(BRAND.nativeMessagingHost)})`,
    );
  }
  for (const file of fs.readdirSync(path.join(GEN, "browser"))) {
    copyInto(path.join(GEN, "browser", file), `apps/browser/src/images/${file}`);
  }

  // 6. Web vault: app manifest, U2F facets, icons, and logos.
  write("apps/web/src/manifest.json", brandText(read("apps/web/src/manifest.json")));
  write(
    "apps/web/src/app-id.json",
    JSON.stringify(
      { trustedFacets: [{ version: { major: 1, minor: 0 }, ids: [BRAND.urls.webVault] }] },
      null,
      2,
    ) + "\n",
  );
  // The connector pages answer the web vault and PassBundle's own extension
  // (apps/web/src/connectors/keykeeper-origins.ts).
  replaceAnchored(
    "apps/web/src/connectors/keykeeper-origins.ts",
    /export const EXTENSION_ORIGINS: readonly string\[\] = \[\];/,
    `export const EXTENSION_ORIGINS: readonly string[] = ${JSON.stringify(
      [extension.chromiumId, extension.edgeStoreId, extension.chromeStoreId]
        .filter((id) => id !== "")
        .map((id) => `chrome-extension://${id}`),
    )};`,
  );
  replaceAnchored("apps/web/src/index.html", /color="#175DDC"/, `color="${BRAND.color}"`);
  replaceAnchored(
    "apps/web/src/index.html",
    /<meta name="theme-color" content="#175DDC" \/>/,
    `<meta name="theme-color" content="${BRAND.color}" />`,
  );
  // The loading screen draws upstream's two background drawings inline, before
  // the app (and its drawings) loads: ours instead, by their size.
  for (const [viewBox, symbol] of [
    ["0 0 501 226", "BackgroundLeftIllustration"],
    ["0 0 506 297", "BackgroundRightIllustration"],
  ]) {
    const ours = fs.readFileSync(path.join(ROOT, "brand/artwork", `${symbol}.svg`), "utf8").trim();
    replaceAnchored(
      "apps/web/src/index.html",
      new RegExp(
        `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="${viewBox}">[\\s\\S]*?</svg>`,
      ),
      () => ours,
    );
  }
  for (const file of fs.readdirSync(path.join(GEN, "web"))) {
    const from = path.join(GEN, "web", file);
    if (file === "favicon.ico") copyInto(from, "apps/web/src/favicon.ico");
    else if (file.startsWith("logo")) copyInto(from, `apps/web/src/images/${file}`);
    else copyInto(from, `apps/web/src/images/icons/${file}`);
  }

  // 7. Links to Bitwarden's website in code: help, products, downloads, legal,
  //    and the page the extension opens after a user installs it. Subdomains
  //    like vault.bitwarden.com are functional and left alone. Tests keep theirs.
  let codeFiles = 0;
  for (const rel of trackedFiles("apps/**/*.ts", "libs/**/*.ts")) {
    if (/\.spec\.ts$|\.stories\.ts$|\/spec-data\/|\/spec\/|\/test\//.test(rel)) continue;
    const source = read(rel);
    const branded = brandHelpPages(
      source.replace(/(["'`])https:\/\/(www\.)?bitwarden\.com\//g, `$1${BRAND.urls.website}/`),
    );
    if (branded !== source) {
      write(rel, branded);
      codeFiles++;
    }
  }
  if (codeFiles < 10)
    fail(`rewrote website links in only ${codeFiles} code files. Upstream changed?`);

  // 7b. Upstream's store listings and download sections (its extension in
  //     each browser's store, its mobile and desktop apps) become our
  //     website's Download page, which links ours.
  const download = `${BRAND.urls.website}/download/`;
  const storeLink =
    /https:\/\/(?:(?:chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/bitwarden[^"'`\s]*|addons\.mozilla\.org\/[^"'`\s]*bitwarden[^"'`\s]*|addons\.opera\.com\/[^"'`\s]*bitwarden[^"'`\s]*|microsoftedge\.microsoft\.com\/addons\/detail\/jbkfoedolllekgbhcbcoahefnbanhhlh[^"'`\s]*|apps\.apple\.com\/[^"'`\s]*\/id(?:1352778147|1137397744)[^"'`\s]*|play\.google\.com\/store\/apps\/details\?id=com\.x8bit\.bitwarden[^"'`\s]*)/g;
  const ourSection = new RegExp(
    `${BRAND.urls.website.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/download/?#downloads-([a-z-]+)`,
    "g",
  );
  let storeLinks = 0;
  for (const rel of trackedFiles(
    "apps/**/*.ts",
    "libs/**/*.ts",
    "apps/**/*.html",
    "libs/**/*.html",
  )) {
    if (/\.spec\.ts$|\.stories\.ts$|\/spec-data\/|\/spec\/|\/test\//.test(rel)) continue;
    const source = read(rel);
    const branded = source
      .replace(storeLink, () => (storeLinks++, download))
      .replace(ourSection, (_, section) =>
        section === "web-browser" ? download : `${download}#apps`,
      );
    if (branded !== source) write(rel, branded);
  }
  if (storeLinks < 6) fail(`rewrote only ${storeLinks} store links. Upstream changed?`);
  // The extension's Download page: no QR code or store badges for upstream's
  // mobile apps, just our Download page's apps section.
  replaceAnchored(
    "apps/browser/src/vault/popup/settings/download-bitwarden.component.html",
    /<div class="tw-flex tw-items-center tw-justify-center tw-my-4">[\s\S]*?download-qr\.png[\s\S]*?<\/div>\s*<div class="tw-flex tw-justify-center tw-gap-4">[\s\S]*?<\/div>/,
    `<br />
    <a
      class="tw-text-primary-600 tw-mt-4 tw-flex tw-no-underline tw-gap-2 tw-items-center"
      href="${download}#apps"
      bitLink
      target="_blank"
      endIcon="bwi-external-link"
    >
      {{ "downloadFromBitwardenNow" | i18n }}
    </a>`,
  );
  checkAddresses();
  checkHelpPages();

  // 8. Theme colors: a brand scale generated from brand.json's color replaces
  //    upstream's blue, in light and dark themes. Appended, so upstream's
  //    theme file merges cleanly.
  const palette = brandPalette(BRAND.color);
  const rgb = (c) => c.join(" ");
  const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
  const scale = Object.entries(palette)
    .map(([step, c]) => `  --color-brand-${step}: ${hex(c)};`)
    .join("\n");
  const themeFile = "libs/components/src/tw-theme.css";
  if (!read(themeFile).includes("--color-brand-700:"))
    fail(`${themeFile} has no brand scale anymore.`);
  write(
    themeFile,
    read(themeFile) +
      `
/* ${BRAND.name} brand palette, generated by brand/apply.mjs from brand.json. */
:root,
.theme_light {
${scale}
  --color-brand-950-rgb: ${palette["950"].join(", ")};
  --color-primary-100: ${rgb(palette["100"])};
  --color-primary-300: ${rgb(palette["400"])};
  --color-primary-600: ${rgb(palette["700"])};
  --color-primary-700: ${rgb(palette["800"])};
  --color-marketing-logo: ${rgb(palette["700"])};
}
.theme_dark {
  --color-primary-100: ${rgb(palette["950"])};
  --color-primary-300: ${rgb(palette["800"])};
  --color-primary-600: ${rgb(palette["400"])};
  --color-primary-700: ${rgb(palette["200"])};
}
`,
  );
  // 8b. The typeface, Google Sans Flex, goes into the shared theme.css, which
  //     tw-theme.css imports and what the extension draws inside websites
  //     imports alone, so every surface has it. Then the look: the design
  //     language for the web vault and the extension's popup, light and dark,
  //     and the brand's illustration colors (DESIGN.md, "The look").
  const fontDir = path.join(ROOT, "brand/assets/fonts");
  for (const font of fs.readdirSync(fontDir).filter((f) => f.endsWith(".woff2"))) {
    addFile(path.join(fontDir, font), `libs/components/src/webfonts/${font}`);
  }
  const sharedThemeFile = "libs/components/src/theme.css";
  if (!/--font-sans:/.test(read(sharedThemeFile)))
    fail(`${sharedThemeFile} doesn't set --font-sans anymore.`);
  write(
    sharedThemeFile,
    read(sharedThemeFile) + "\n" + fs.readFileSync(path.join(ROOT, "brand/fonts.css"), "utf8"),
  );
  write(
    themeFile,
    read(themeFile) + "\n" + fs.readFileSync(path.join(ROOT, "brand/look.css"), "utf8"),
  );

  // Older SCSS and the autofill UI injected into websites hard-code the blue.
  for (const rel of trackedFiles(
    "apps/browser/src/**/*.scss",
    "apps/browser/src/autofill/**/*.ts",
    "libs/assets/src/**/*.ts",
  )) {
    if (/\.spec\.ts$/.test(rel)) continue;
    const source = read(rel);
    const branded = source.replace(/#175ddc/gi, BRAND.color);
    if (branded !== source) write(rel, branded);
  }
  // The save bar's palettes are PassBundle's in the source already
  // (content/components/constants/styles.ts).

  // 9. The icon inside login fields, and the shield on the save-password bar.
  const markPath = /\bd="([^"]+)"/.exec(
    fs.readFileSync(path.join(ROOT, "brand/assets/mark.svg"), "utf8"),
  )[1];
  const inlineIcon = (size, color) =>
    `'<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-3 0 32 32" fill="none" data-brand="${BRAND.name}"><path fill="${color}" fill-rule="evenodd" d="${markPath}"/></svg>'`;
  replaceAnchored(
    "apps/browser/src/autofill/utils/svg-icons.ts",
    /export const logoIcon =\s*'[^']*';/,
    `export const logoIcon =\n  ${inlineIcon(14, BRAND.color)};`,
  );
  replaceAnchored(
    "apps/browser/src/autofill/utils/svg-icons.ts",
    /export const logoLockedIcon =\s*'[^']*';/,
    `export const logoLockedIcon =\n  ${inlineIcon(16, "#8A8A8A")};`,
  );
  // 10. Upstream's icon font has a brand shield glyph (and a plain shield used
  //     as the brand in places). Draw our mark instead, in the text color.
  const iconCss = "libs/angular/src/scss/bwicons/styles/style.css";
  if (!/\.bwi-bitwarden-shield:before/.test(read(iconCss)))
    fail(`${iconCss} has no brand shield glyph anymore.`);
  const maskSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 0 32 32"><path fill="black" fill-rule="evenodd" d="${markPath}"/></svg>`,
  );
  write(
    iconCss,
    read(iconCss) +
      `
/* ${BRAND.name}: the brand shield glyphs draw our mark. Added by brand/apply.mjs. */
.bwi-bitwarden-shield:before,
.bwi-shield:before {
  content: "" !important;
  display: inline-block;
  width: 1em;
  height: 1em;
  background-color: currentColor;
  -webkit-mask: url("data:image/svg+xml,${maskSvg}") center / contain no-repeat;
  mask: url("data:image/svg+xml,${maskSvg}") center / contain no-repeat;
}
`,
  );

  replaceAnchored(
    "apps/browser/src/autofill/content/components/icons/shield.ts",
    /viewBox="0 0 14 16"([\s\S]*?)d="[^"]*"/,
    `viewBox="-3 0 32 32" data-brand="${BRAND.name}"$1fill-rule="evenodd"\n        d="${markPath}"`,
  );

  // 11. The command-line tool: its command, its environment variables, its
  //     data folder, its own version, and its help and messages. Upstream's
  //     code reads upstream's variable names; apps/cli/src/keykeeper/env.ts
  //     copies ours to them at startup. See docs/cli.md in the meta repo.
  brandCli();

  console.log(
    `brand: applied "${BRAND.name}" to ${touched.size} files ` +
      `(${locales.length} locale files, ${templates} templates)`,
  );
}

/**
 * Whether `key` is a composite ML-DSA-87 and ECDSA P-384 public key (RFC
 * 10073) in standard base64: 2,689 bytes, the P-384 point uncompressed. Its
 * signatures are checked in apps/cli/src/keykeeper/release-signature.ts.
 */
function isCompositeKey(key) {
  if (typeof key !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(key)) {
    return false;
  }
  const bytes = Buffer.from(key, "base64");
  return bytes.length === 2689 && bytes[2592] === 0x04 && bytes.toString("base64") === key;
}

function brandCli() {
  const cli = BRAND.cli;
  if (
    cli == null ||
    !/^[a-z][a-z0-9-]*$/.test(cli.command ?? "") ||
    !/^[A-Z][A-Z0-9]*_$/.test(cli.envPrefix ?? "") ||
    cli.envPrefix === "BW_" ||
    !/^https:\/\//.test(cli.releases ?? "") ||
    !/^[\w.-]+\/[\w.-]+$/.test(cli.releaseRepository ?? "") ||
    !Array.isArray(cli.releaseKeys) ||
    !cli.releaseKeys.every(isCompositeKey)
  ) {
    fail(
      'brand.json needs "cli": {"command", "envPrefix" (such as "EXAMPLE_"), "releases" (an https address), ' +
        '"releaseRepository" (owner/name on GitHub), "releaseKeys" (the CLI release key\'s public halves, ' +
        "composite ML-DSA-87 and ECDSA P-384 keys in standard base64, 3,588 characters each; empty until it's made)}.",
    );
  }
  // The tool's own version: the release's, or a development build's.
  const version = process.env.BRAND_CLI_VERSION || "0.0.0-dev";
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) {
    fail(`BRAND_CLI_VERSION "${version}" isn't a version such as 0.1.2.`);
  }
  const command = cli.command;
  const prefix = cli.envPrefix;

  write(
    "apps/cli/src/keykeeper/brand.ts",
    read("apps/cli/src/keykeeper/brand.ts").replace(
      /export const CLI_BRAND: CliBrand = \{[\s\S]*?\n\};/,
      `export const CLI_BRAND: CliBrand = ${JSON.stringify(
        {
          name: BRAND.name,
          command,
          envPrefix: prefix,
          version,
          releases: cli.releases,
          releaseRepository: cli.releaseRepository,
          releaseKeys: cli.releaseKeys,
          // The server `script get` asks by default: the product's own service.
          server: BRAND.urls.webVault,
        },
        null,
        2,
      )};`,
    ),
  );
  if (!read("apps/cli/src/keykeeper/brand.ts").includes(JSON.stringify(cli.releases))) {
    fail("apps/cli/src/keykeeper/brand.ts no longer has CLI_BRAND. Update brand/apply.mjs.");
  }

  // Help, examples, and messages everywhere in the tool: the command, the
  // product's name, and the session variable people are told to export.
  // Comments change too, which is harmless.
  const counts = { command: 0, name: 0, session: 0 };
  // "*" matches across folders in a git pathspec.
  for (const rel of trackedFiles("apps/cli/src/*.ts")) {
    // Our own files say what they mean already.
    if (/\.spec\.ts$|\/keykeeper\//.test(rel)) continue;
    const source = read(rel);
    const branded = source
      // "bw login", "| bw encode", "$ bw unlock", "\`bw send template\`", '"bw move"'.
      .replace(/\bbw(?= [a-z"-])/g, () => (counts.command++, command))
      // Not "Bitwarden_CLI/" (the user agent) nor "Bitwarden-licensed" (a comment).
      .replace(/\bBitwarden\b(?![_-])/g, () => (counts.name++, BRAND.name))
      // Saved files' names when they have none: "BitwardenAttachment-<time>".
      .replace(/\bBitwarden(?=Attachment-|SendFile-)/g, BRAND.name)
      // Example file names: "--output ./exp/bw.csv".
      .replace(/\bbw(?=\.(csv|json)\b)/g, command)
      .replace(/(export |\$env:|`)BW_SESSION\b/g, (_, before) => {
        counts.session++;
        return `${before}${prefix}SESSION`;
      });
    if (branded !== source) write(rel, branded);
  }
  if (counts.command < 100 || counts.name < 8 || counts.session < 6) {
    fail(`branded too little of the CLI (${JSON.stringify(counts)}). Upstream changed?`);
  }

  // Its data folder is "<name> CLI" (from the replacement above), or what
  // PASSBUNDLE_APPDATA_DIR says. Upstream's portable folder next to the
  // program ("bw-data") is gone: a folder beside a program others can reach
  // (a shared tools folder, say) would hold the person's tokens and API key.
  const container = "apps/cli/src/service-container/service-container.ts";
  if ((read(container).match(new RegExp(`${BRAND.name} CLI"`, "g")) ?? []).length < 4) {
    fail(`${container} no longer names the data folder "Bitwarden CLI". Update brand/apply.mjs.`);
  }
  replaceAnchored(
    container,
    /const relativeDataDir = path\.join\(path\.dirname\(process\.execPath\), "bw-data"\);\s*if \(fs\.existsSync\(relativeDataDir\)\) \{\s*p = relativeDataDir;\s*\} else if \(process\.env\.BITWARDENCLI_APPDATA_DIR\)/,
    "if (process.env.BITWARDENCLI_APPDATA_DIR)",
  );
  replaceAnchored(
    "apps/cli/src/commands/completion.command.ts",
    /this\.zshCompletion\("bw", program\)/,
    `this.zshCompletion(${JSON.stringify(command)}, program)`,
  );

  // The server: the brand's by default; "config server" with no address
  // shows it, and setting it to the brand's own address goes back to it.
  const u = BRAND.urls;
  const host = new URL(u.webVault).host;
  replaceAnchored(
    "apps/cli/src/platform/commands/config.command.ts",
    /env\.hasBaseUrl\(\) \? env\.getUrls\(\)\.base : "https:\/\/bitwarden\.com"/,
    `env.hasBaseUrl() ? env.getUrls().base : ${JSON.stringify(u.webVault)}`,
  );
  replaceAnchored(
    "apps/cli/src/platform/commands/config.command.ts",
    /url === "null" \|\| url === "bitwarden\.com" \|\| url === "https:\/\/bitwarden\.com"/,
    ["null", BRAND.domain, `https://${BRAND.domain}`, host, u.webVault, `${u.webVault}/`]
      .map((value) => `url === ${JSON.stringify(value)}`)
      .join(" || "),
  );

  // Examples and links in help and messages.
  const examples = [
    ["apps/cli/src/program.ts", /https:\/\/bitwarden\.example\.com/g, "https://vault.example.com"],
    ["apps/cli/src/program.ts", /https:\/\/bw\.company\.com/, "https://vault.company.com"],
    ["apps/cli/src/program.ts", /config server bitwarden\.com/, `config server ${BRAND.domain}`],
    [
      "apps/cli/src/program.ts",
      /https:\/\/vault\.bitwarden\.com\/#\/send\//,
      `${u.webVault}/#/send/`,
    ],
    [
      "apps/cli/src/tools/send/models/send.response.ts",
      /"https:\/\/send\.bitwarden\.com\/#"/,
      JSON.stringify(u.send),
    ],
  ];
  for (const [rel, pattern, replacement] of examples) {
    replaceAnchored(rel, pattern, replacement);
  }

  // Export files are named after the product.
  replaceAnchored(
    "libs/tools/export-vault-core/src/services/export-helper.ts",
    /return "bitwarden" \+ \(prefix/,
    `return ${JSON.stringify(BRAND.name.toLowerCase())} + (prefix`,
  );
}

if (process.argv.includes("--revert")) revert();
else apply();
