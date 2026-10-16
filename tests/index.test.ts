import { expect, test } from "bun:test";
import { hello } from "../src/index";

test("hello returns greeting", () => {
  expect(hello("World")).toBe("Hello, World!");
});
