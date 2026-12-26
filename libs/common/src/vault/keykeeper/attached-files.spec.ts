import { CipherType } from "../enums";

import { attachedFiles, itemsNotInCsv } from "./attached-files";

describe("attachedFiles", () => {
  it("counts every file of every item", () => {
    expect(
      attachedFiles([
        { attachments: [{}, {}], deletedDate: null },
        { attachments: [{}] },
        { attachments: [] },
        { attachments: null },
        {},
      ]),
    ).toBe(3);
    expect(attachedFiles([])).toBe(0);
  });

  it("leaves out those of items in the trash", () => {
    expect(
      attachedFiles([
        { attachments: [{}], deletedDate: "2026-12-25T10:00:00.000Z" },
        { attachments: [{}], deletedDate: new Date() },
        { attachments: [{}], deletedDate: null },
      ]),
    ).toBe(1);
  });
});

describe("itemsNotInCsv", () => {
  it("counts all but logins and secure notes, and none in the trash", () => {
    expect(
      itemsNotInCsv([
        { type: CipherType.Login },
        { type: CipherType.SecureNote, deletedDate: null },
        { type: CipherType.Card },
        { type: CipherType.Identity, deletedDate: null },
        { type: CipherType.SshKey },
        { type: CipherType.Card, deletedDate: "2026-12-25T10:00:00.000Z" },
      ]),
    ).toBe(3);
    expect(itemsNotInCsv([])).toBe(0);
  });
});
