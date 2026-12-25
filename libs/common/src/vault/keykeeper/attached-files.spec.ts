import { attachedFiles } from "./attached-files";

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
