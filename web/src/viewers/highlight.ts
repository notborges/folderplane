import { extensionOf } from "../files/fileTypes";

// A small, honest highlighter: comments, strings, numbers, keywords and keys
// for the formats people keep on a home server. It doesn't parse; it colours
// the tokens a reader scans for. Unknown formats stay plain.

export type TokenKind = "plain" | "comment" | "string" | "number" | "keyword" | "key" | "punctuation" | "tag";

export interface Token {
  kind: TokenKind;
  text: string;
}

interface Language {
  comments: RegExp[];
  keywords: ReadonlySet<string>;
  /** Object keys and config names, e.g. `"name":` or `name =`. */
  keys?: RegExp;
  tags?: boolean;
}

const words = (list: string) => new Set(list.split(" "));

const C_COMMENTS = [/\/\/[^\n]*/y, /\/\*[\s\S]*?(?:\*\/|$)/y];
const HASH_COMMENTS = [/#[^\n]*/y];

const LANGUAGES: Record<string, Language> = {
  js: {
    comments: C_COMMENTS,
    keywords: words("const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of this super null undefined true false yield static get set interface type enum implements declare readonly as satisfies keyof void never unknown any"),
  },
  go: {
    comments: C_COMMENTS,
    keywords: words("package import func return if else for range switch case default break continue go defer select chan map struct interface type var const nil true false make new len cap append error string int int64 uint8 byte rune bool float64"),
  },
  python: {
    comments: HASH_COMMENTS,
    keywords: words("def class return if elif else for while in not and or is import from as with try except finally raise lambda yield pass break continue global nonlocal None True False async await self"),
  },
  rust: {
    comments: C_COMMENTS,
    keywords: words("fn let mut pub use mod struct enum impl trait for in if else match loop while return self Self crate super where as const static ref move async await dyn true false Some None Ok Err"),
  },
  c: {
    comments: C_COMMENTS,
    keywords: words("int char void float double long short unsigned signed struct union enum typedef const static extern return if else for while do switch case break continue sizeof include define NULL true false class public private protected namespace template auto"),
  },
  shell: {
    comments: HASH_COMMENTS,
    keywords: words("if then else elif fi for in do done while case esac function return export local echo exit set unset readonly source"),
  },
  json: { comments: [], keywords: words("true false null"), keys: /"(?:[^"\\\n]|\\.)*"(?=\s*:)/y },
  yaml: { comments: HASH_COMMENTS, keywords: words("true false null yes no on off"), keys: /[\w.-]+(?=\s*:(?:\s|$))/y },
  toml: { comments: HASH_COMMENTS, keywords: words("true false"), keys: /[\w.-]+(?=\s*=)/y },
  ini: { comments: [/[#;][^\n]*/y], keywords: words("true false yes no on off"), keys: /[\w.-]+(?=\s*=)/y },
  css: { comments: [/\/\*[\s\S]*?(?:\*\/|$)/y], keywords: words("important media supports keyframes from to"), keys: /[\w-]+(?=\s*:)/y },
  sql: {
    comments: [/--[^\n]*/y, /\/\*[\s\S]*?(?:\*\/|$)/y],
    keywords: words("select from where and or not insert into values update set delete create table index view drop alter add join left right inner outer on as group by order having limit offset distinct null is in primary key references default union all SELECT FROM WHERE AND OR NOT INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX DROP ALTER JOIN LEFT ON AS GROUP BY ORDER LIMIT NULL PRIMARY KEY"),
  },
  markup: { comments: [/<!--[\s\S]*?(?:-->|$)/y], keywords: new Set(), tags: true },
};

const BY_EXTENSION: Record<string, string> = {
  js: "js", mjs: "js", cjs: "js", jsx: "js", ts: "js", tsx: "js", mts: "js",
  go: "go", py: "python", rs: "rust", rb: "python",
  c: "c", h: "c", cpp: "c", hpp: "c", cc: "c", cs: "c", java: "c", kt: "c", swift: "c", php: "c",
  sh: "shell", bash: "shell", zsh: "shell", fish: "shell", env: "shell",
  json: "json", jsonc: "json", lock: "json",
  yaml: "yaml", yml: "yaml", toml: "toml", ini: "ini", conf: "ini", cfg: "ini", properties: "ini",
  css: "css", scss: "css", less: "css", sql: "sql",
  html: "markup", htm: "markup", xml: "markup", svg: "markup", vue: "markup", plist: "markup",
};

const BY_NAME: Record<string, string> = { dockerfile: "shell", makefile: "shell", caddyfile: "ini", ".bashrc": "shell", ".zshrc": "shell", ".gitignore": "shell" };

export function languageFor(name: string): string | null {
  return BY_NAME[name.toLowerCase()] ?? BY_EXTENSION[extensionOf(name)] ?? null;
}

/** Highlighting beyond this many characters costs more than it helps. */
export const HIGHLIGHT_LIMIT = 120_000;

const STRING = /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?/y;
const NUMBER = /-?\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)\b/iy;
const WORD = /[A-Za-z_$][\w$]*/y;
const TAG = /<\/?[A-Za-z][\w:.-]*|\/?>/y;
const PUNCTUATION = /[{}[\]();,.:=<>+\-*/%!&|^~?]/y;

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index;
  const match = pattern.exec(text);
  return match && match[0].length > 0 ? match[0] : null;
}

export function highlight(text: string, languageId: string): Token[] {
  const language = LANGUAGES[languageId];
  if (!language) return [{ kind: "plain", text }];
  const tokens: Token[] = [];
  let plain = "";
  const push = (kind: TokenKind, value: string) => {
    if (kind === "plain") {
      plain += value;
      return;
    }
    if (plain) tokens.push({ kind: "plain", text: plain });
    plain = "";
    tokens.push({ kind, text: value });
  };

  let index = 0;
  while (index < text.length) {
    let matched: string | null = null;
    for (const comment of language.comments) {
      matched = matchAt(comment, text, index);
      if (matched) {
        push("comment", matched);
        break;
      }
    }
    if (matched) {
      index += matched.length;
      continue;
    }
    const candidates: Array<[TokenKind, RegExp | undefined]> = [
      ["key", language.keys],
      ["tag", language.tags ? TAG : undefined],
      ["string", STRING],
      ["number", NUMBER],
    ];
    for (const [kind, pattern] of candidates) {
      if (!pattern) continue;
      matched = matchAt(pattern, text, index);
      if (matched) {
        push(kind, matched);
        break;
      }
    }
    if (matched) {
      index += matched.length;
      continue;
    }
    const word = matchAt(WORD, text, index);
    if (word) {
      push(language.keywords.has(word) ? "keyword" : "plain", word);
      index += word.length;
      continue;
    }
    const punctuation = matchAt(PUNCTUATION, text, index);
    push(punctuation ? "punctuation" : "plain", punctuation ?? text[index]!);
    index += 1;
  }
  if (plain) tokens.push({ kind: "plain", text: plain });
  return tokens;
}
