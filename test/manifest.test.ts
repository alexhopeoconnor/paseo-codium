import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../paseo-plugin.json", import.meta.url), "utf8")) as {
  id: string;
  name: string;
  requirements: { paseo: string };
};
const metadata = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};
const ranges = manifest.requirements.paseo.split("||").map(range => range.trim());

describe("Codium plugin admission", () => {
  it("keeps the reviewed manifest identity", () => {
    expect(manifest.id).toBe("codium");
    expect(manifest.name).toBe("VSCodium");
    expect(metadata.version).toBe("0.4.6");
  });

  it("admits the exact 0.21.1, 0.21.2 and 0.21.5 hosts while retaining the accepted 0.19 range", () => {
    // Host admission uses npm semver. ^0.19.0 covers 0.19.x, so the exact
    // 0.21.1, 0.21.2 and 0.21.5 targets need their own alternatives.
    expect(ranges).toEqual(["^0.19.0", "0.21.1", "0.21.2", "0.21.5"]);
    expect(ranges).toContain("0.21.1");
    expect(ranges).toContain("0.21.2");
    expect(ranges).toContain("0.21.5");
    expect(ranges).toContain("^0.19.0");
  });
});
