import { describe, expect, it } from "vitest";

import { picturePath } from "./paths";

describe("picturePath", () => {
  it("joins a Linux or macOS folder with a slash", () => {
    expect(picturePath("/home/ann/.local/share/dev.pinlo.desktop/images", "a.png")).toBe(
      "/home/ann/.local/share/dev.pinlo.desktop/images/a.png",
    );
    expect(picturePath("/Users/ann/Library/Application Support/x/images/", "a.png")).toBe(
      "/Users/ann/Library/Application Support/x/images/a.png",
    );
  });

  it("keeps a Windows folder's backslashes, drive or network", () => {
    expect(picturePath("C:\\Users\\ann\\AppData\\Roaming\\x\\images", "a.png")).toBe(
      "C:\\Users\\ann\\AppData\\Roaming\\x\\images\\a.png",
    );
    expect(picturePath("\\\\server\\share\\images", "a.png")).toBe("\\\\server\\share\\images\\a.png");
  });
});
