import { describe, expect, it, vi } from "vitest";
import type { Bookmark } from "../bridge";

vi.mock("./documents", () => ({ record: () => {} }));
vi.mock("./store", () => ({ activeDoc: () => null, activePage: () => 1, get: () => ({}), set: () => {} }));
const { branchEnd, levelsAt, moved, placed, without } = await import("./bookmarks");

const tree = (text: string): Bookmark[] => text.split(" ").map((word) => ({ title: word.replace(/^-*/, ""), level: word.match(/^-*/)![0].length, page: 1, source: null }));
const shape = (marks: Bookmark[]) => marks.map((mark) => "-".repeat(mark.level) + mark.title).join(" ");
const marks = tree("a -b --c -d e");

describe("bookmarks", () => {
  it("knows where a branch ends", () => expect([branchEnd(marks, 0), branchEnd(marks, 1), branchEnd(marks, 4)]).toEqual([4, 3, 5]));
  it("adds before, after, inside and at the end", () => {
    const [made] = tree("x");
    expect(shape(placed(marks, 1, "before", made!))).toBe("a -x -b --c -d e");
    expect(shape(placed(marks, 1, "after", made!))).toBe("a -b --c -x -d e");
    expect(shape(placed(marks, 1, "child", made!))).toBe("a -b --c --x -d e");
    expect(shape(placed(marks, -1, "after", made!))).toBe("a -b --c -d e x");
  });
  it("removes a whole branch", () => expect(shape(without(marks, 0))).toBe("e"));
  it("moves a branch with its children", () => {
    expect(shape(moved(marks, 1, 5, 0))).toBe("a -d e b -c");
    expect(shape(moved(marks, 4, 1, 1))).toBe("a -e -b --c -d");
    expect(shape(moved(marks, 3, 4, 2))).toBe("a -b --c --d e");
    expect(moved(marks, 1, 2, 1)).toBe(marks);
    expect(moved(marks, 1, 3, 1)).toBe(marks);
  });
  it("limits how deep a bookmark can go", () => {
    expect(levelsAt(marks, 0, -1)).toEqual([0, 0]);
    expect(levelsAt(marks, 2, 1)).toEqual([2, 2]);
    expect(levelsAt(marks, 5, 4)).toEqual([0, 1]);
  });
});
