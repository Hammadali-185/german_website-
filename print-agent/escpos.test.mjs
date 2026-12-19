import test from "node:test";
import assert from "node:assert/strict";
import { buildEscPos, encodePc850 } from "./escpos.mjs";

test("German characters map to code page PC850", () => {
  assert.deepEqual(encodePc850("ÄÖÜäöüß"), [0x8e, 0x99, 0x9a, 0x84, 0x94, 0x81, 0xe1]);
  assert.deepEqual(encodePc850("A1 "), [0x41, 0x31, 0x20]);
  assert.deepEqual(encodePc850("5€"), [0x35, 0xd5]);
  assert.deepEqual(encodePc850("🍕"), [0x3f]);
});

test("euro sign switches to Windows-1252 so the printer draws €", () => {
  const bytes = [...buildEscPos({ lines: [{ text: "5€" }], cut: false })];
  const mark = [0x35, 0x1b, 0x74, 16, 0x80, 0x1b, 0x74, 19];
  const at = bytes.findIndex((_, index) => mark.every((value, offset) => bytes[index + offset] === value));
  assert.ok(at > 0);
});

test("receipt starts with init, Chinese mode off, PC850 and ends with feed and cut", () => {
  const bytes = [...buildEscPos({ lines: [{ text: "Käse", bold: true, align: "center", double: true }], cut: true })];
  assert.deepEqual(bytes.slice(0, 7), [0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 19]);
  const text = [0x4b, 0x84, 0x73, 0x65, 0x0a];
  const at = bytes.findIndex((_, index) => text.every((value, offset) => bytes[index + offset] === value));
  assert.ok(at > 0, "line text with LF present");
  assert.deepEqual(bytes.slice(at - 9, at), [0x1b, 0x61, 1, 0x1d, 0x21, 0x11, 0x1b, 0x45, 1]);
  assert.deepEqual(bytes.slice(-4), [0x1d, 0x56, 0x42, 0x00]);
});

test("double-strike is on for the whole receipt and tall lines use double height only", () => {
  const bytes = [...buildEscPos({ lines: [{ text: "A", tall: true }, { text: "B" }], cut: false })];
  assert.deepEqual(bytes.slice(9, 12), [0x1b, 0x47, 1]);
  const a = bytes.indexOf(0x41);
  assert.deepEqual(bytes.slice(a - 6, a), [0x1d, 0x21, 0x02, 0x1b, 0x45, 0]);
  const b = bytes.indexOf(0x42);
  assert.deepEqual(bytes.slice(b - 6, b), [0x1d, 0x21, 0x00, 0x1b, 0x45, 0]);
});

test("compact address lines use tight spacing and normal height", () => {
  const bytes = [...buildEscPos({ lines: [{ text: "A", tall: true }, { text: "Georg", compact: true, bold: true, heavy: true }, { text: "B", tall: true }], cut: false })];
  const georg = [0x47, 0x65, 0x6f, 0x72, 0x67];
  const at = bytes.findIndex((_, index) => georg.every((value, offset) => bytes[index + offset] === value));
  assert.ok(at > 0);
  assert.deepEqual(bytes.slice(at - 12, at - 9), [0x1b, 0x33, 26]);
  assert.deepEqual(bytes.slice(at - 6, at), [0x1d, 0x21, 0x00, 0x1b, 0x45, 1]);
  const after = bytes.indexOf(0x42, at + georg.length);
  const restore = bytes.findIndex((value, index) => index > at && value === 0x1b && bytes[index + 1] === 0x32);
  assert.ok(restore > at && restore < after);
});

test("heavy text is printed twice on the same spot", () => {
  const bytes = [...buildEscPos({ lines: [{ text: "Bar", bold: true, heavy: true }], cut: false })];
  const word = [0x42, 0x61, 0x72];
  const at = bytes.findIndex((_, index) => word.every((value, offset) => bytes[index + offset] === value));
  assert.ok(at > 0);
  assert.deepEqual(bytes.slice(at, at + 9), [...word, 0x08, 0x08, 0x08, ...word]);
});

test("Normal still enlarges marked lines, and every short size keeps tall and double lines short", () => {
  const receipt = { lines: [{ text: "A", tall: true }, { text: "B" }, { text: "C", double: true }], cut: false };
  const sizeBefore = (bytes, code) => {
    const at = bytes.indexOf(code);
    return bytes.slice(at - 6, at);
  };
  const normal = [...buildEscPos(receipt)];
  assert.deepEqual(sizeBefore(normal, 0x41), [0x1d, 0x21, 0x02, 0x1b, 0x45, 0]);
  assert.deepEqual(sizeBefore(normal, 0x42), [0x1d, 0x21, 0x00, 0x1b, 0x45, 0]);
  assert.deepEqual(sizeBefore(normal, 0x43), [0x1d, 0x21, 0x11, 0x1b, 0x45, 0]);
  for (const fontSize of ["klein", "kurz", "kuerzer", "sehrkurz"]) {
    const bytes = [...buildEscPos(receipt, { fontSize })];
    assert.deepEqual(sizeBefore(bytes, 0x41), [0x1d, 0x21, 0x00, 0x1b, 0x45, 0], fontSize);
    assert.deepEqual(sizeBefore(bytes, 0x42), [0x1d, 0x21, 0x00, 0x1b, 0x45, 0], fontSize);
    assert.deepEqual(sizeBefore(bytes, 0x43), [0x1d, 0x21, 0x00, 0x1b, 0x45, 0], fontSize);
  }
  const kurz = [...buildEscPos(receipt, { fontSize: "kurz" })];
  assert.ok(kurz.findIndex((value, index) => value === 0x1b && kurz[index + 1] === 0x4d && kurz[index + 2] === 1) > 0);
  const kuerzer = [...buildEscPos(receipt, { fontSize: "kuerzer" })];
  assert.ok(kuerzer.findIndex((value, index) => value === 0x1b && kuerzer[index + 1] === 0x33 && kuerzer[index + 2] === 22) > 0);
  const sehrkurz = [...buildEscPos(receipt, { fontSize: "sehrkurz" })];
  assert.ok(sehrkurz.findIndex((value, index) => value === 0x1b && sehrkurz[index + 1] === 0x33 && sehrkurz[index + 2] === 16) > 0);
});

test("cut can be disabled", () => {
  const bytes = [...buildEscPos({ lines: [], cut: false })];
  assert.notDeepEqual(bytes.slice(-4), [0x1d, 0x56, 0x42, 0x00]);
});
