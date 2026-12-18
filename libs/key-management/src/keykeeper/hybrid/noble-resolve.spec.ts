// Keykeeper: the web vault's, the extension's, and the desktop app's webpack
// look only in the top-level node_modules, where @noble/hashes is 1.x
// (pkijs's), while noble's post-quantum and curves need the 2.x npm nests
// beside them. Bundled with 1.x, the KEM builds but fails when it runs, so
// those builds resolve noble's own requests as Node does
// (libs/shared/keykeeper-noble-resolve.js). This checks that what it resolves
// is the copy noble depends on, and that it leaves every other request alone.
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";

type Resource = { request: string; context?: string };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resolveNobleRequest } = require("../../../../shared/keykeeper-noble-resolve") as {
  resolveNobleRequest: (resource: Resource) => void;
};

/** The version of the package a resolved file is in, by its name. */
function versionOf(file: string, name: string): string {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const { name: found, version } = JSON.parse(readFileSync(manifest, "utf8"));
      if (found === name) {
        return version;
      }
    }
  }
  throw new Error(`${file} isn't in ${name}`);
}

/** The folder of one of a noble package's own files. */
const folderOf = (request: string) => dirname(require.resolve(request));

describe("noble's own requests, as the web builds resolve them", () => {
  it.each([
    ["@noble/post-quantum", "@noble/post-quantum/hybrid.js"],
    ["@noble/curves", "@noble/curves/nist.js"],
  ])("from %s, @noble/hashes is the 2.x it depends on", (_, file) => {
    const resource: Resource = { request: "@noble/hashes/utils.js", context: folderOf(file) };
    resolveNobleRequest(resource);
    expect(resource.request).not.toBe("@noble/hashes/utils.js");
    expect(versionOf(resource.request, "@noble/hashes")).toMatch(/^2\./);
  });

  it("from @noble/post-quantum, @noble/curves is a 2.x, as it depends on", () => {
    const context = folderOf("@noble/post-quantum/hybrid.js");
    const resource: Resource = { request: "@noble/curves/nist.js", context };
    resolveNobleRequest(resource);
    expect(versionOf(resource.request, "@noble/curves")).toMatch(/^2\./);
  });

  it("leaves a request from anywhere else as it is", () => {
    for (const context of [__dirname, undefined]) {
      const resource: Resource = { request: "@noble/hashes/utils.js", context };
      resolveNobleRequest(resource);
      expect(resource.request).toBe("@noble/hashes/utils.js");
    }
  });

  it("leaves any other package's request from noble as it is", () => {
    const resource: Resource = {
      request: "some-other-package/index.js",
      context: folderOf("@noble/post-quantum/hybrid.js"),
    };
    resolveNobleRequest(resource);
    expect(resource.request).toBe("some-other-package/index.js");
  });
});
