import { expect, test } from "vitest";
import { parsePages } from "./pages";

test("page ranges", () => {
  expect(parsePages("3, 1-2,2", 5)).toEqual([1, 2, 3]);
  for (const bad of ["", "0", "4-2", "6", "1-", "a"]) expect(parsePages(bad, 5)).toBeNull();
});
