import { Fragment, type ReactNode } from "react";

// A small CommonMark-ish renderer that builds React elements directly, so no
// HTML from the file is ever injected. Raw HTML in Markdown is shown as text.
// It covers what READMEs and notes use: headings, paragraphs, emphasis, code,
// links, lists (nested by indentation), quotes, rules and GFM tables.

const SAFE_LINK = /^(https?:|mailto:)/i;

export function renderMarkdown(source: string): ReactNode {
  return renderBlocks(source.replace(/\r\n?/g, "\n").split("\n"), "b");
}

function renderBlocks(lines: string[], keyPrefix: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  let index = 0;
  const key = () => `${keyPrefix}${blocks.length}`;

  while (index < lines.length) {
    const line = lines[index]!;

    if (line.trim() === "") {
      index += 1;
      continue;
    }

    const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trimStart().startsWith(fence[1]!)) body.push(lines[index++]!);
      index += 1;
      blocks.push(<pre key={key()} data-language={fence[2] || undefined}><code>{body.join("\n")}</code></pre>);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const Tag = `h${heading[1]!.length}` as "h1";
      blocks.push(<Tag key={key()}>{renderInline(heading[2]!)}</Tag>);
      index += 1;
      continue;
    }

    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={key()} />);
      index += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index]!)) body.push(lines[index++]!.replace(/^\s*>\s?/, ""));
      blocks.push(<blockquote key={key()}>{renderBlocks(body, `${key()}q`)}</blockquote>);
      continue;
    }

    if (isTableStart(lines, index)) {
      const rows: string[][] = [];
      const header = splitRow(lines[index]!);
      index += 2;
      while (index < lines.length && lines[index]!.includes("|") && lines[index]!.trim() !== "") rows.push(splitRow(lines[index++]!));
      blocks.push(
        <div key={key()} className="md-table">
          <table>
            <thead><tr>{header.map((cell, column) => <th key={column}>{renderInline(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{header.map((_, column) => <td key={column}>{renderInline(row[column] ?? "")}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]!);
      const indent = listMatch[1]!.length;
      const items: string[][] = [];
      while (index < lines.length) {
        const current = lines[index]!;
        const item = LIST_ITEM.exec(current);
        if (item && item[1]!.length === indent && /\d/.test(item[2]!) === ordered) {
          items.push([item[3]!]);
        } else if (current.trim() === "" ? isContinuation(lines, index + 1, indent) : leadingSpaces(current) > indent || !startsBlock(current)) {
          items.at(-1)!.push(current.slice(Math.min(leadingSpaces(current), indent + 2)));
        } else {
          break;
        }
        index += 1;
      }
      const children = items.map((item, itemIndex) => {
        const task = /^\[([ xX])\]\s+/.exec(item[0]!);
        if (task) item[0] = item[0]!.slice(task[0].length);
        const content = item.length === 1 ? renderInline(item[0]!) : renderBlocks(item, `${key()}i${itemIndex}`);
        return (
          <li key={itemIndex} data-task={task ? "" : undefined}>
            {task && <input type="checkbox" checked={task[1] !== " "} disabled aria-label={task[1] !== " " ? "Done" : "Not done"} />}
            {content}
          </li>
        );
      });
      const start = ordered ? Number.parseInt(listMatch[2]!, 10) : 1;
      blocks.push(ordered ? <ol key={key()} start={start === 1 ? undefined : start}>{children}</ol> : <ul key={key()}>{children}</ul>);
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index]!.trim() !== "" && (paragraph.length === 0 || !startsBlock(lines[index]!))) {
      paragraph.push(lines[index++]!.trim());
    }
    blocks.push(<p key={key()}>{renderInline(paragraph.join("\n"))}</p>);
  }
  return blocks;
}

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

function leadingSpaces(line: string): number {
  return line.length - line.trimStart().length;
}

function startsBlock(line: string): boolean {
  return /^\s*(#{1,6}\s|>|```|~~~|[-*+]\s|\d{1,9}[.)]\s)/.test(line) || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line);
}

function isContinuation(lines: string[], index: number, indent: number): boolean {
  const next = lines[index];
  return next !== undefined && next.trim() !== "" && leadingSpaces(next) > indent;
}

function isTableStart(lines: string[], index: number): boolean {
  const separator = lines[index + 1];
  return lines[index]!.includes("|") && separator !== undefined && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(separator);
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
}

// Inline spans, earliest match wins. Code first, so nothing inside it is parsed.
const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>|(\*\*|__)(?=\S)([\s\S]*?\S)\8|(\*|_)(?=\S)([\s\S]*?\S)\10(?![\w*])|~~(?=\S)([\s\S]*?\S)~~|(\n)/;

export function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length > 0) {
    const match = INLINE.exec(rest);
    if (!match) {
      nodes.push(rest);
      break;
    }
    if (match.index > 0) nodes.push(rest.slice(0, match.index));
    const [whole, , code, imageAlt, imageUrl, linkText, linkUrl, autolink, , strong, , emphasis, strike, newline] = match;
    if (code !== undefined) nodes.push(<code key={key}>{code.trim()}</code>);
    else if (imageUrl !== undefined) nodes.push(link(imageAlt || imageUrl, imageUrl, key));
    else if (linkUrl !== undefined) nodes.push(link(renderInline(linkText!), linkUrl, key));
    else if (autolink !== undefined) nodes.push(link(autolink, autolink, key));
    else if (strong !== undefined) nodes.push(<strong key={key}>{renderInline(strong)}</strong>);
    else if (emphasis !== undefined) nodes.push(<em key={key}>{renderInline(emphasis)}</em>);
    else if (strike !== undefined) nodes.push(<del key={key}>{renderInline(strike)}</del>);
    else if (newline !== undefined) nodes.push(" ");
    key += 1;
    rest = rest.slice(match.index + whole.length);
  }
  return nodes;
}

function link(children: ReactNode, url: string, key: number): ReactNode {
  if (!SAFE_LINK.test(url)) return <Fragment key={key}>{children}</Fragment>;
  return <a key={key} href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
}
