import { minutesOf } from "../web/catalogue.ts";
import type { ItemSection, Money, PriceOption } from "../web/catalogue.ts";

export type ParsePrice = (text: string, currency: string) => Money | null;
export type ParsedItem = { title: string; summary: string; options: PriceOption[]; sections: ItemSection[]; warnings: string[] };

type Block =
  | { kind: "heading"; depth: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "other" };

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", euro: "\u20ac",
  pound: "\u00a3", yen: "\u00a5", cent: "\u00a2", deg: "\u00b0", times: "\u00d7", divide: "\u00f7", plusmn: "\u00b1", micro: "\u00b5",
  middot: "\u00b7", bull: "\u2022", hellip: "\u2026", laquo: "\u00ab", raquo: "\u00bb", lsquo: "\u2018", rsquo: "\u2019",
  ldquo: "\u201c", rdquo: "\u201d", sect: "\u00a7", para: "\u00b6", iexcl: "\u00a1", iquest: "\u00bf", ordf: "\u00aa", ordm: "\u00ba",
  frac12: "\u00bd", frac14: "\u00bc", frac34: "\u00be", sup2: "\u00b2", sup3: "\u00b3", szlig: "\u00df", aelig: "\u00e6",
  AElig: "\u00c6", oslash: "\u00f8", Oslash: "\u00d8", eth: "\u00f0", ETH: "\u00d0", thorn: "\u00fe", THORN: "\u00de",
};
// The accented letters HTML names (&eacute;, &Ntilde;, &uuml;): each mark with the letters it has a name for.
const MARKS: Record<string, [string, string]> = {
  acute: ["\u0301", "aeiouyAEIOUY"], grave: ["\u0300", "aeiouAEIOU"], circ: ["\u0302", "aeiouAEIOU"], tilde: ["\u0303", "anoANO"],
  uml: ["\u0308", "aeiouyAEIOUY"], ring: ["\u030a", "aA"], cedil: ["\u0327", "cC"],
};
const entity = (name: string): string | undefined => {
  if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
  const accented = /^([A-Za-z])(acute|grave|circ|tilde|uml|ring|cedil)$/.exec(name);
  if (accented === null || !MARKS[accented[2]][1].includes(accented[1])) return undefined;
  return (accented[1] + MARKS[accented[2]][0]).normalize("NFC");
};
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

// The text of inline markdown as a reader sees it: emphasis, links, code and escapes reduced to their words, images and HTML dropped.
export function inlineText(source: string): string {
  const kept: string[] = [];
  const keep = (text: string) => `\u0000${kept.push(text) - 1}\u0000`;
  let text = source.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks: string, code: string) => {
    const inner = code.replace(/\n/g, " ");
    return keep(/^ .* $/.test(inner) && inner.trim() !== "" ? inner.slice(1, -1) : inner);
  });
  text = text.replace(/\\\n/g, " ").replace(/\\(.)/g, (whole, char: string) => (PUNCTUATION.test(char) ? keep(char) : whole));
  text = text.replace(/<((?:https?|mailto|ftp):[^\s<>]*|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/gi, (_, address: string) => keep(address));
  text = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<br\s*\/?>/gi, " ").replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g, "");
  text = text.replace(/!\[[^\]]*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, "");
  text = text.replace(/\[([^\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, "$1");
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text
      .replace(/(\*{1,3})(?=[^\s*])([^*]*?[^\s*])\1(?!\*)/g, "$2")
      .replace(/(^|[^\p{L}\p{N}_])(_{1,3})(?=[^\s_])([^_]*?[^\s_])\2(?![\p{L}\p{N}_])/gu, "$1$3")
      .replace(/(~~?)(?=[^\s~])([^~]*?[^\s~])\1(?!~)/g, "$2");
  }
  text = text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return entity(name) ?? whole;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex as string, 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  });
  return text.replace(/\s+/g, " ").trim().replace(/\u0000(\d+)\u0000/g, (_, index: string) => kept[Number(index)]);
}

const BLANK = /^[ \t]*$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const BREAK = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const BLOCK_TAGS = "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|"
  + "figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|"
  + "optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul";
// HTML that starts a block: a comment, a raw-text element, or a block-level tag; a line holding only one other tag starts one too,
// but cannot end a paragraph.
const HTML = new RegExp(`^ {0,3}(?:<!--|<(?:script|pre|style|textarea)(?:[\\s>]|$)|<\\/?(?:${BLOCK_TAGS})(?:[\\s/>]|$))`, "i");
const HTML_ALONE = /^ {0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>\s*$/;
const INDENTED = /^(?: {4}|\t)/;
const ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:[ \t]*\S/;

const width = (indent: string) => indent.replace(/\t/g, "    ").length;

function cells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const out: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      current += "|";
      i++;
    } else if (text[i] === "|") {
      out.push(current);
      current = "";
    } else current += text[i];
  }
  out.push(current);
  return out.map((cell) => cell.trim());
}

// Whether a line opens a block that ends a paragraph: a heading, fence, break, quote, HTML, or a list item with text that is not
// an ordered item from another number than 1.
function interrupts(line: string): boolean {
  if (ATX.test(line) || FENCE.test(line) || BREAK.test(line) || QUOTE.test(line) || HTML.test(line)) return true;
  const item = ITEM.exec(line);
  return item !== null && item[4] !== undefined && item[4].trim() !== "" && (/^[-+*]$/.test(item[2]) || /^1[.)]$/.test(item[2]));
}

function table(lines: string[], at: number): { rows: string[][]; end: number } | null {
  const header = lines[at];
  const delimiter = lines[at + 1];
  if (delimiter === undefined || !header.includes("|") || !delimiter.includes("|") || !DELIMITER.test(delimiter.trim())) return null;
  const columns = cells(header).length;
  if (cells(delimiter).length !== columns) return null;
  const rows = [cells(header).map(inlineText)];
  let i = at + 2;
  while (i < lines.length && !BLANK.test(lines[i]) && !interrupts(lines[i])) {
    const row = cells(lines[i]).slice(0, columns).map(inlineText);
    while (row.length < columns) row.push("");
    rows.push(row);
    i++;
  }
  return { rows, end: i };
}

const listKind = (marker: string) => (/\d/.test(marker) ? marker.slice(-1) : marker);

// One list: the text of each item's first paragraph. Nested lists and an item's later paragraphs are not items of this list.
function list(lines: string[], at: number): { items: string[]; end: number } {
  const kind = listKind((ITEM.exec(lines[at]) as RegExpExecArray)[2]);
  const items: string[] = [];
  let i = at;
  while (i < lines.length) {
    const match = ITEM.exec(lines[i]);
    if (match === null || listKind(match[2]) !== kind || BREAK.test(lines[i])) break;
    const spaces = width(match[3] ?? " ");
    const offset = width(match[1]) + match[2].length + (spaces > 4 ? 1 : spaces);
    const paragraph: string[] = [];
    // Five or more spaces after the marker start indented code: the item has no paragraph of its own first.
    let open = spaces <= 4;
    if (open && (match[4] ?? "").trim() !== "") paragraph.push((match[4] as string).trim());
    let blank = false;
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (BLANK.test(line)) {
        blank = true;
        i++;
        continue;
      }
      if (width(/^[ \t]*/.exec(line)?.[0] ?? "") >= offset) {
        const inner = line.trim();
        if (open && (!blank || paragraph.length === 0) && !interrupts(inner)) paragraph.push(inner);
        else open = false;
        blank = false;
        i++;
        continue;
      }
      if (blank || ITEM.test(line)) break;
      if (open && paragraph.length > 0 && !interrupts(line)) {
        paragraph.push(line.trim());
        i++;
        continue;
      }
      break;
    }
    const text = inlineText(paragraph.join("\n").replace(/^\[[ xX]\][ \t]+/, ""));
    if (text !== "") items.push(text);
    if (i >= lines.length || !ITEM.test(lines[i])) break;
  }
  return { items, end: i };
}

// The blocks of the markdown subset the catalogue files use: ATX and setext headings, paragraphs, pipe tables and lists.
// Code, quotes, HTML and breaks are read past so their text is never taken for content.
function blocks(markdown: string): Block[] {
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) out.push({ kind: "paragraph", text: inlineText(paragraph.join("\n")) });
    paragraph = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (BLANK.test(line)) {
      flush();
      i++;
      continue;
    }
    if (paragraph.length > 0 && SETEXT.test(line)) {
      const text = inlineText(paragraph.join("\n"));
      paragraph = [];
      out.push({ kind: "heading", depth: line.trim().startsWith("=") ? 1 : 2, text });
      i++;
      continue;
    }
    const heading = ATX.exec(line);
    if (heading) {
      flush();
      out.push({ kind: "heading", depth: heading[1].length, text: inlineText(heading[2] ?? "") });
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence && !(fence[2][0] === "`" && fence[3].includes("`"))) {
      flush();
      const close = new RegExp(`^ {0,3}${fence[2][0] === "`" ? "`" : "~"}{${fence[2].length},}[ \\t]*$`);
      i++;
      while (i < lines.length && !close.test(lines[i])) i++;
      i++;
      out.push({ kind: "other" });
      continue;
    }
    if (BREAK.test(line)) {
      flush();
      out.push({ kind: "other" });
      i++;
      continue;
    }
    const found = table(lines, i);
    if (found) {
      flush();
      out.push({ kind: "table", rows: found.rows });
      i = found.end;
      continue;
    }
    if (ITEM.test(line) && (paragraph.length === 0 || interrupts(line))) {
      flush();
      const parsed = list(lines, i);
      out.push({ kind: "list", items: parsed.items });
      i = parsed.end;
      continue;
    }
    if (paragraph.length === 0 && DEFINITION.test(line)) {
      out.push({ kind: "other" });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      i++;
      while (i < lines.length && !BLANK.test(lines[i]) && (QUOTE.test(lines[i]) || !interrupts(lines[i]))) i++;
      out.push({ kind: "other" });
      continue;
    }
    if (HTML.test(line) || (paragraph.length === 0 && HTML_ALONE.test(line))) {
      flush();
      const raw = /^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i.exec(line);
      const ends = line.trimStart().startsWith("<!--") ? (text: string) => text.includes("-->")
        : raw ? (text: string) => text.toLowerCase().includes(`</${raw[1].toLowerCase()}>`) : null;
      if (ends) {
        while (i < lines.length && !ends(lines[i])) i++;
        i++;
      } else {
        while (i < lines.length && !BLANK.test(lines[i])) i++;
      }
      out.push({ kind: "other" });
      continue;
    }
    if (paragraph.length === 0 && INDENTED.test(line)) {
      while (i < lines.length && (BLANK.test(lines[i]) || INDENTED.test(lines[i]))) i++;
      out.push({ kind: "other" });
      continue;
    }
    paragraph.push(line.trim());
    i++;
  }
  flush();
  return out;
}

type Open = ItemSection & { tables: string[][][] };

// One item file: the first # title, the first paragraph after it before any ## section (the summary), and every ## section
// in its order, with its paragraphs and list items, under the heading the file gives it. A section holding a pipe table is
// the price section, whatever its heading and language: its tables give the price options (a row's price is its first cell
// parsePrice reads in the currency, its label the other cells joined by " - "), and it is not one of the sections.
export function parseItemMarkdown(markdown: string, parsePrice: ParsePrice, currency: string): ParsedItem {
  if (typeof markdown !== "string") throw new RangeError("markdown is text");
  if (typeof parsePrice !== "function") throw new RangeError("parsePrice is a function of the text and the currency");
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw new RangeError("currency is an upper-case ISO 4217 code");
  const item: ParsedItem = { title: "", summary: "", options: [], sections: [], warnings: [] };
  const opened: Open[] = [];
  let current: Open | null = null;
  let titled = false;
  let summarised = false;
  for (const block of blocks(markdown)) {
    if (block.kind === "heading") {
      if (block.depth === 1 && !titled) {
        item.title = block.text;
        titled = true;
        current = null;
      } else if (block.depth === 2) {
        current = { heading: block.text, paragraphs: [], bullets: [], tables: [] };
        opened.push(current);
      }
      continue;
    }
    if (current === null) {
      if (block.kind === "paragraph" && titled && !summarised) {
        item.summary = block.text;
        summarised = true;
      }
      continue;
    }
    if (block.kind === "paragraph" && block.text !== "") current.paragraphs.push(block.text);
    else if (block.kind === "list") current.bullets.push(...block.items);
    else if (block.kind === "table") current.tables.push(block.rows);
  }
  let tables = 0;
  for (const { heading, paragraphs, bullets, tables: found } of opened) {
    const text = paragraphs.length > 0 || bullets.length > 0;
    if (found.length > 0) {
      for (const rows of found) {
        tables++;
        rows.slice(1).forEach((row, index) => {
          const where = `price table ${tables} row ${index + 1}`;
          const prices = row.map((cell) => (cell === "" ? null : parsePrice(cell, currency)));
          const at = prices.findIndex((price) => price !== null);
          if (at === -1) return item.warnings.push(`${where} has no price in ${currency}: ${row.join(" | ")}`);
          const price = prices[at] as number;
          if (!Number.isSafeInteger(price) || price < 0) return item.warnings.push(`${where} has a price that is not 0 or more: ${row[at]}`);
          const label = row.filter((cell, cellIndex) => cellIndex !== at && cell !== "").join(" - ");
          item.options.push({ label, minutes: minutesOf(label), price, priceText: row[at] });
        });
      }
      if (text) item.warnings.push(`the text beside the price table under ## ${heading} is in no section`);
    } else if (heading === "") {
      if (text) item.warnings.push("a ## heading without words: its text is in no section");
    } else if (text) item.sections.push({ heading, paragraphs, bullets });
  }
  if (!titled || item.title === "") item.warnings.push("no # title");
  if (item.options.length === 0) item.warnings.push(tables === 0 ? "no price table" : "no price in the price tables");
  return item;
}
