import { describe, expect, it } from "vitest";
import { describePresence, typingLabel, typingNow } from "./presence";

const now = new Date(2026, 11, 27, 18, 0);
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("presence labels", () => {
  it("describes online and last seen", () => {
    expect(describePresence({ userId: "u", online: true, lastSeenAt: null }, now)).toBe("online");
    expect(describePresence({ userId: "u", online: false, lastSeenAt: ago(20_000) }, now)).toBe("last seen just now");
    expect(describePresence({ userId: "u", online: false, lastSeenAt: ago(5 * 60_000) }, now)).toBe("last seen 5 min ago");
    expect(describePresence({ userId: "u", online: false, lastSeenAt: ago(3 * 3600_000) }, now)).toMatch(/^last seen today at /);
    expect(describePresence({ userId: "u", online: false, lastSeenAt: ago(20 * 3600_000) }, now)).toMatch(
      /^last seen yesterday at /,
    );
    expect(describePresence({ userId: "u", online: false, lastSeenAt: null }, now)).toBeNull();
    expect(describePresence(undefined, now)).toBeNull();
  });

  it("expires typing and words it for groups", () => {
    expect(typingNow({ a: 1500, b: 900 }, 1000)).toEqual(["a"]);
    expect(typingLabel([])).toBeNull();
    expect(typingLabel(["Ravi"])).toBe("Ravi is typing…");
    expect(typingLabel(["Ravi", "Asha"])).toBe("Ravi and Asha are typing…");
    expect(typingLabel(["A", "B", "C"])).toBe("3 people are typing…");
  });
});
