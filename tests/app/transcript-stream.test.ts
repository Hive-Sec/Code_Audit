import { describe, expect, test } from "bun:test";
import { INITIAL_CURSOR, advanceCursor } from "../../src/app/transcript/stream";

// KAN-51: o cursor de polling do SSE nunca volta nem fica preso.

describe("advanceCursor", () => {
  test("starts at 0", () => {
    expect(INITIAL_CURSOR).toEqual({ since: 0 });
  });

  test("an empty batch leaves the cursor unchanged", () => {
    const cursor = { since: 3 };
    expect(advanceCursor(cursor, [])).toBe(cursor);
  });

  test("advances to the highest seq seen", () => {
    expect(
      advanceCursor({ since: 0 }, [{ seq: 1 }, { seq: 3 }, { seq: 2 }]),
    ).toEqual({ since: 3 });
  });

  test("never moves backwards even with an out-of-order, older batch", () => {
    expect(advanceCursor({ since: 10 }, [{ seq: 2 }])).toEqual({ since: 10 });
  });
});
