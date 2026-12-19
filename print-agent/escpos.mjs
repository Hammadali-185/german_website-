/**
 * ESC/POS byte builder for 80/58 mm receipt printers such as the Vretti V330M.
 * Only widely supported commands are used: init, code page, Chinese mode off, align, bold, size, feed, cut.
 */

const ESC = 0x1b;
const GS = 0x1d;
const FS = 0x1c;
const LF = 0x0a;

/**
 * ESC t 19 selects PC858: the same German letters as PC850, plus the euro sign at 0xD5.
 */
export const CODE_PAGE_PC850 = 19;

const PC850 = new Map(
  Object.entries({
    Ç: 0x80, ü: 0x81, é: 0x82, â: 0x83, ä: 0x84, à: 0x85, å: 0x86, ç: 0x87, ê: 0x88, ë: 0x89, è: 0x8a, ï: 0x8b,
    î: 0x8c, ì: 0x8d, Ä: 0x8e, Å: 0x8f, É: 0x90, æ: 0x91, Æ: 0x92, ô: 0x93, ö: 0x94, ò: 0x95, û: 0x96, ù: 0x97,
    ÿ: 0x98, Ö: 0x99, Ü: 0x9a, ø: 0x9b, "£": 0x9c, Ø: 0x9d, á: 0xa0, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5,
    "ª": 0xa6, "º": 0xa7, "¿": 0xa8, "®": 0xa9, "¬": 0xaa, "½": 0xab, "¼": 0xac, "¡": 0xad, "«": 0xae, "»": 0xaf,
    Á: 0xb5, Â: 0xb6, À: 0xb7, "©": 0xb8, ã: 0xc6, Ã: 0xc7, Ê: 0xd2, Ë: 0xd3, È: 0xd4, Í: 0xd6, Î: 0xd7, Ï: 0xd8,
    Ó: 0xe0, ß: 0xe1, Ô: 0xe2, Ò: 0xe3, õ: 0xe4, Õ: 0xe5, µ: 0xe6, Ú: 0xe9, Û: 0xea, Ù: 0xeb, ý: 0xec, Ý: 0xed,
    "´": 0xef, "±": 0xf1, "¾": 0xf3, "§": 0xf5, "÷": 0xf6, "°": 0xf8, "·": 0xfa, "¹": 0xfb, "³": 0xfc, "²": 0xfd,
    "\u00a0": 0x20, "€": 0xd5,
  }),
);

export function encodePc850(text) {
  const bytes = [];
  for (const char of String(text).normalize("NFC")) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code >= 0x20 && code < 0x7f) bytes.push(code);
    else bytes.push(PC850.get(char) ?? 0x3f);
  }
  return bytes;
}

/**
 * Normal keeps the previous slip. Klein and the three short sizes ignore tall and double,
 * so every line stays at single height.
 */
const FONT_SIZES = {
  normal: { normal: 0x00, tall: 0x02, double: 0x11, fontB: false, spacing: null },
  klein: { normal: 0x00, tall: 0x00, double: 0x00, fontB: false, spacing: null },
  kurz: { normal: 0x00, tall: 0x00, double: 0x00, fontB: true, spacing: null },
  kuerzer: { normal: 0x00, tall: 0x00, double: 0x00, fontB: true, spacing: 22 },
  sehrkurz: { normal: 0x00, tall: 0x00, double: 0x00, fontB: true, spacing: 16 },
};

export function normalizeFontSize(value) {
  if (value === "klein" || value === "kurz" || value === "kuerzer" || value === "sehrkurz" || value === "normal") return value;
  return "normal";
}

function presetFor(fontSize) {
  return FONT_SIZES[normalizeFontSize(fontSize)];
}

/** GS ! size byte. Short presets stay at single height even when the slip marks a line tall or double. */
function sizeByte(line, fontSize) {
  const size = presetFor(fontSize);
  if (line.double) return size.double;
  if (line.tall) return size.tall;
  return size.normal;
}

function writeChars(out, text) {
  let plain = "";
  const flush = () => {
    if (!plain) return;
    out.push(...encodePc850(plain));
    plain = "";
  };
  for (const char of String(text ?? "")) {
    if (char !== "€") {
      plain += char;
      continue;
    }
    flush();
    // PC858's euro byte prints as E on this printer. Windows-1252 stores € at 0x80.
    out.push(ESC, 0x74, 16, 0x80, ESC, 0x74, CODE_PAGE_PC850);
  }
  flush();
}

function writeRun(out, text, bold, heavy) {
  out.push(ESC, 0x45, bold ? 1 : 0);
  const chars = [...String(text ?? "")];
  writeChars(out, text);
  if (heavy && chars.length) {
    for (let index = 0; index < chars.length; index += 1) out.push(0x08);
    writeChars(out, text);
  }
}

/**
 * @param {{ lines: Array<{ text: string, align?: "left"|"center"|"right", bold?: boolean, double?: boolean, tall?: boolean, heavy?: boolean, parts?: Array<{ text: string, bold?: boolean, heavy?: boolean }> }>, cut?: boolean }} receipt
 */
export function buildEscPos(receipt, { codePage = CODE_PAGE_PC850, feedLines = 4, fontSize = "normal" } = {}) {
  const preset = presetFor(fontSize);
  const out = [
    ESC, 0x40, // initialize
    FS, 0x2e, // leave Chinese double-byte mode so bytes >= 0x80 are single characters
    ESC, 0x74, codePage,
    ESC, 0x32, // default line spacing
    ESC, 0x47, 1, // double-strike: darker strokes on thin thermal print
  ];
  if (preset.fontB) out.push(ESC, 0x4d, 1); // Font B is the printer's smaller built-in font
  if (preset.spacing != null) out.push(ESC, 0x33, preset.spacing);
  let tight = false;
  for (const line of receipt.lines ?? []) {
    const nextTight = Boolean(line.compact);
    if (nextTight !== tight) {
      // 26 dots sits the address lines against each other, unless this preset is already tighter.
      const tightDots = preset.spacing == null ? 26 : Math.min(26, preset.spacing);
      if (nextTight) out.push(ESC, 0x33, tightDots);
      else if (preset.spacing != null) out.push(ESC, 0x33, preset.spacing);
      else out.push(ESC, 0x32);
      tight = nextTight;
    }
    const align = line.align === "center" ? 1 : line.align === "right" ? 2 : 0;
    out.push(ESC, 0x61, align);
    out.push(GS, 0x21, sizeByte(line, fontSize));
    if (line.parts?.length) {
      for (const part of line.parts) writeRun(out, part.text, Boolean(part.bold), Boolean(part.heavy));
    } else {
      writeRun(out, line.text, Boolean(line.bold), Boolean(line.heavy));
    }
    out.push(LF);
  }
  out.push(ESC, 0x45, 0, ESC, 0x47, 0, GS, 0x21, 0, ESC, 0x61, 0);
  out.push(ESC, 0x64, feedLines);
  if (receipt.cut !== false) out.push(GS, 0x56, 0x42, 0x00); // feed and partial cut; ignored by printers without a cutter
  return Buffer.from(out);
}
