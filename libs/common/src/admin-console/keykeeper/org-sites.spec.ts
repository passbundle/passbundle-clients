import { MAX_WORK_SITES, orgSiteList, parseWorkSites } from "./org-sites";

// DESIGN.md, "Work and personal", "Work sites".
describe("an organization's work sites", () => {
  it("are read one per line, in lower case, without a trailing dot, each once", () => {
    expect(parseWorkSites(" Intuit.com \n\ndentalsupply.example.\nintuit.com\r\n")).toEqual({
      sites: ["intuit.com", "dentalsupply.example"],
    });
    expect(parseWorkSites("")).toEqual({ sites: [] });
  });

  it("refuse a line that isn't a website's domain, in plain words", () => {
    for (const line of ["https://intuit.com", "intuit.com/login", "intuit", "a b.com", "-x.com"]) {
      expect(parseWorkSites(`ok.example\n${line}`)).toEqual({
        error: `${line} isn't a website's domain, like example.com.`,
      });
    }
  });

  it("are at most 50", () => {
    const many = Array.from({ length: MAX_WORK_SITES + 1 }, (_, i) => `site${i}.example`);
    expect(parseWorkSites(many.join("\n"))).toEqual({ error: "At most 50 work sites." });
    expect(parseWorkSites(many.slice(1).join("\n"))).toEqual({ sites: many.slice(1) });
  });

  it("from the server are only its text", () => {
    expect(orgSiteList(["intuit.com", 3, null, ""])).toEqual(["intuit.com"]);
    expect(orgSiteList(undefined)).toEqual([]);
  });
});
