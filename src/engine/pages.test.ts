import { expect, test } from "vitest";
import { findPage, parsePages, webAddress } from "./pages";

test("page ranges", () => {
  expect(parsePages("3, 1-2,2", 5)).toEqual([1, 2, 3]);
  for (const bad of ["", "0", "4-2", "6", "1-", "a"]) expect(parsePages(bad, 5)).toBeNull();
});

test("pages are found by name first, then number", () => {
  const pages = ["2", "A-101 - PLAN", "A-102"].map((label) => ({ label }));
  expect(["2", "a-101", "A-102", "3", "9", " "].map((text) => findPage(pages, text))).toEqual([1, 2, 3, 3, null, null]);
});

test("only real web and email addresses become links", () => {
  expect(webAddress("example.com/a b")).toBeNull();
  expect(webAddress("example")).toBeNull();
  expect(webAddress("javascript:alert(1)")).toBeNull();
  expect(webAddress("file:///C:/x.exe")).toBeNull();
  expect(webAddress("example.com/specs")).toBe("https://example.com/specs");
  expect(webAddress("http://example.com")).toBe("http://example.com/");
  expect(webAddress("a@example.com")).toBe("mailto:a@example.com");
});
