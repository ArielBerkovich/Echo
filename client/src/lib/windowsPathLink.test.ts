import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pastedWindowsPath, windowsPathFromHref, windowsPathHref } from "./windowsPathLink.js";

describe("Windows file and folder links", () => {
  it("recognizes absolute drive paths across drive letters and path types", () => {
    for (const path of ["C:\\", "M:\\Shared folder\\document.pdf", "z:\\Projects\\", "D:\\תהליכים\\איכות"]) {
      assert.equal(pastedWindowsPath(path), path);
    }
  });

  it("recognizes UNC shares, including share roots with a trailing separator", () => {
    for (const path of ["\\\\server\\share", "\\\\server\\share\\", "\\\\files.example.com\\team\\folder\\report.xlsx"]) {
      assert.equal(pastedWindowsPath(path), path);
    }
  });

  it("trims pasted surrounding whitespace and Explorer quotes", () => {
    assert.equal(pastedWindowsPath('  "M:\\Shared folder\\file.txt"  '), "M:\\Shared folder\\file.txt");
  });

  it("rejects relative paths and malformed or unsafe Windows paths", () => {
    for (const path of ["M:relative.txt", "M:/folder", "\\\\server", "\\\\server\\\\share", "M:\\bad?name.txt", "M:\\bad\nname"]) {
      assert.equal(pastedWindowsPath(path), null);
    }
  });

  it("round-trips drive and UNC paths through the Echo link scheme", () => {
    for (const path of ["R:\\Shared files\\Q1 (final).xlsx", "\\\\server\\share\\תהליכים\\איכות\\file.pdf"]) {
      assert.equal(windowsPathFromHref(windowsPathHref(path)), path);
    }
  });

  it("converts Windows drive file URLs and rejects malformed encoded paths", () => {
    assert.equal(windowsPathFromHref("file:///M:/Shared%20folder/report.txt"), "M:\\Shared folder\\report.txt");
    assert.equal(windowsPathFromHref("echo-path:M%3A%5Cbad%ZZ"), null);
    assert.equal(windowsPathFromHref("echo-path:M%3Arelative.txt"), null);
  });
});
