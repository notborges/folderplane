import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Raw design values live in src/styles/tokens.css. Everywhere else refers to
// them by role, so a colour, size or timing changes in one place. This lint check
// keeps it that way; each failure names the file, line and declaration.

const SOURCE = join(import.meta.dir, "../src");
const TOKENS = "styles/tokens.css";

interface Declaration {
  file: string;
  line: number;
  property: string;
  value: string;
}

function stylesheets(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return stylesheets(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

function declarations(): Declaration[] {
  const found: Declaration[] = [];
  for (const path of stylesheets(SOURCE)) {
    const file = relative(SOURCE, path);
    if (file === TOKENS) continue;
    // Blank out comments but keep line breaks, so line numbers stay true.
    const text = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, " "));
    const pattern = /([a-z-]+)\s*:\s*([^;{}]+);/g;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const line = text.slice(0, match.index).split("\n").length;
      found.push({ file, line, property: match[1]!, value: match[2]!.trim() });
    }
  }
  return found;
}

const all = declarations();
const describeDeclaration = (d: Declaration) => `${d.file}:${d.line}  ${d.property}: ${d.value}`;

function violations(applies: (d: Declaration) => boolean, allowed: (value: string) => boolean): string[] {
  return all.filter(d => applies(d) && !allowed(d.value)).map(describeDeclaration);
}

const usesToken = (value: string) => value.includes("var(--");
const keyword = (...words: string[]) => (value: string) => words.includes(value);

let failures = 0;
function check(rule: string, problems: string[]) {
  if (problems.length === 0) return;
  failures += problems.length;
  console.error(`${rule}:\n${problems.join("\n")}`);
}

if (all.length === 0) throw new Error("No stylesheet declarations found; check the source path.");

const colour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|(?<![\w-])(?:white|black)(?![\w-])/i;
check("Use color tokens", violations(() => true, value => !colour.test(value)));
const relativeSize = (value: string) => /^[\d.]+em$|^\d+%$/.test(value);
check("Use typography tokens", [
  ...violations(d => d.property === "font-size", value => usesToken(value) || relativeSize(value) || value === "0" || value === "inherit"),
  ...violations(d => d.property === "font-weight", value => usesToken(value) || value === "inherit"),
  ...violations(d => d.property === "line-height", value => usesToken(value) || value === "inherit" || value === "0"),
  ...violations(d => d.property === "letter-spacing", value => usesToken(value) || value === "0"),
  ...violations(d => d.property === "font", value => value === "inherit" || !/\b\d{3}\b|\d+px|\/\s*[\d.]+\b/.test(value)),
]);
check("Use radius tokens", violations(
  d => d.property.startsWith("border") && d.property.endsWith("radius"),
  value => usesToken(value) || keyword("0", "inherit", "50%")(value),
));
// 1ms or less supports delayed property flips and reduced-motion overrides.
const literalTime = /(?<![\w.-])(?:\d*\.)?\d+m?s\b/g;
const tooLong = (value: string) => (value.match(literalTime) ?? []).some(time => (time.endsWith("ms") ? parseFloat(time) : parseFloat(time) * 1000) > 1);
check("Use motion tokens", violations(d => /^(?:transition|animation)/.test(d.property), value => !tooLong(value)));
check("Use named layers", violations(d => d.property === "z-index", value => usesToken(value) || /^-?\d$/.test(value)));

if (failures) process.exit(1);
console.log("Stylesheet token checks passed.");
