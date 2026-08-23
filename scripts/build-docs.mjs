import { readFile, writeFile } from "node:fs/promises";

const pages = [
  {
    slug: "index",
    label: "Introduction",
    eyebrow: "Documentation / 01",
    source: "docs/guide/index.md",
  },
  {
    slug: "quickstart",
    label: "Quick start",
    eyebrow: "Documentation / 02",
    source: "docs/guide/quickstart.md",
  },
  {
    slug: "tools",
    label: "Tool reference",
    eyebrow: "Documentation / 03",
    source: "docs/guide/tools.md",
  },
  {
    slug: "workflows",
    label: "Workflows",
    eyebrow: "Documentation / 04",
    source: "docs/guide/workflows.md",
  },
  {
    slug: "security",
    label: "Security & limits",
    eyebrow: "Documentation / 05",
    source: "docs/guide/security.md",
  },
];

const packageMetadata = JSON.parse(await readFile("package.json", "utf8"));
if (typeof packageMetadata.version !== "string") throw new Error("package.json is missing a version");

const htmlEscape = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const slugify = (value) =>
  value
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const humanHref = (href) => {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  return href.replace(/\.md(#.*)?$/, ".html$1");
};

function renderInline(value) {
  const code = [];
  let rendered = htmlEscape(value).replace(/`([^`]+)`/g, (_, content) => {
    const index = code.push(`<code>${content}</code>`) - 1;
    return `\u0000CODE${index}\u0000`;
  });

  rendered = rendered.replace(/\[([^\]]+)]\(([^)]+)\)/g, (_, label, href) => {
    const target = humanHref(href);
    const external = /^https?:/.test(target) ? ' target="_blank" rel="noreferrer"' : "";
    return `<a href="${htmlEscape(target)}"${external}>${label}</a>`;
  });
  rendered = rendered.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  rendered = rendered.replace(/\u0000CODE(\d+)\u0000/g, (_, index) => code[Number(index)]);
  return rendered;
}

function tableCells(line) {
  const source = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let cell = "";
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "\\" && source[index + 1] === "|") {
      cell += "|";
      index += 1;
    } else if (source[index] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += source[index];
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isTableSeparator(line) {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function metadata(markdown) {
  const title = markdown.match(/^#\s+(.+)$/m)?.[1] ?? "Documentation";
  const summary = markdown.match(/^>\s+(.+)$/m)?.[1] ?? "PicassoWeb documentation.";
  return { title, summary };
}

function headings(markdown) {
  const seen = new Map();
  return markdown
    .split("\n")
    .flatMap((line) => {
      const match = /^(#{2,3})\s+(.+)$/.exec(line);
      if (!match) return [];
      const base = slugify(match[2]);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return [{ level: match[1].length, text: match[2], id: count ? `${base}-${count + 1}` : base }];
    });
}

function renderMarkdown(markdown) {
  const lines = markdown.split("\n");
  const output = [];
  const ids = headings(markdown);
  let headingIndex = 0;
  let paragraph = [];
  let list = null;
  let code = null;
  let skippedTitle = false;
  let skippedSummary = false;

  const closeParagraph = () => {
    if (!paragraph.length) return;
    output.push(`<p>${renderInline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };

  const closeList = () => {
    if (!list) return;
    output.push(`</${list}>`);
    list = null;
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const fence = /^```([\w-]*)\s*$/.exec(line);
    if (fence) {
      closeParagraph();
      closeList();
      if (code) {
        output.push(
          `<div class="docs-code"><div class="docs-code-bar"><span>${htmlEscape(code.language || "text")}</span><button type="button" data-copy-code>Copy</button></div><pre><code>${htmlEscape(code.lines.join("\n"))}</code></pre></div>`,
        );
        code = null;
      } else {
        code = { language: fence[1], lines: [] };
      }
      continue;
    }

    if (code) {
      code.lines.push(line);
      continue;
    }

    if (!skippedTitle && /^#\s+/.test(line)) {
      skippedTitle = true;
      continue;
    }

    if (!skippedSummary && /^>\s+/.test(line)) {
      skippedSummary = true;
      continue;
    }

    const nextLine = lines[lineIndex + 1];
    if (line.trim().startsWith("|") && nextLine && isTableSeparator(nextLine)) {
      closeParagraph();
      closeList();
      const headers = tableCells(line);
      const rows = [];
      let rowIndex = lineIndex + 2;
      while (rowIndex < lines.length && lines[rowIndex].trim().startsWith("|")) {
        rows.push(tableCells(lines[rowIndex]));
        rowIndex += 1;
      }
      output.push(
        `<div class="docs-table-wrap"><table><thead><tr>${headers.map((cell) => `<th scope="col">${renderInline(cell)}</th>`).join("")}</tr></thead><tbody>${rows
          .map(
            (row) =>
              `<tr>${headers.map((_, cellIndex) => `<td>${renderInline(row[cellIndex] ?? "")}</td>`).join("")}</tr>`,
          )
          .join("")}</tbody></table></div>`,
      );
      lineIndex = rowIndex - 1;
      continue;
    }

    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) {
      closeParagraph();
      closeList();
      const item = ids[headingIndex++];
      output.push(`<h${item.level} id="${item.id}">${renderInline(item.text)}</h${item.level}>`);
      continue;
    }

    const quote = /^>\s+(.+)$/.exec(line);
    if (quote) {
      closeParagraph();
      closeList();
      output.push(`<blockquote><p>${renderInline(quote[1])}</p></blockquote>`);
      continue;
    }

    const unordered = /^[-*]\s+(.+)$/.exec(line);
    const ordered = /^\d+\.\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      closeParagraph();
      const nextList = unordered ? "ul" : "ol";
      if (list !== nextList) {
        closeList();
        list = nextList;
        output.push(`<${list}>`);
      }
      output.push(`<li>${renderInline((unordered || ordered)[1])}</li>`);
      continue;
    }

    if (/^---+$/.test(line)) {
      closeParagraph();
      closeList();
      output.push("<hr />");
      continue;
    }

    if (!line.trim()) {
      closeParagraph();
      closeList();
      continue;
    }

    paragraph.push(line.trim());
  }

  closeParagraph();
  closeList();
  return output.join("\n");
}

function pageTemplate(page, markdown, index) {
  const { title, summary } = metadata(markdown);
  const toc = headings(markdown);
  const sourceUrl = `https://github.com/blackridder22/PicassoWeb/blob/main/${page.source}`;
  const previous = pages[index - 1];
  const next = pages[index + 1];

  const navigation = pages
    .map(
      (item, navIndex) =>
        `<a href="${item.slug}.html"${item.slug === page.slug ? ' aria-current="page"' : ""}><span>${String(navIndex + 1).padStart(2, "0")}</span>${item.label}</a>`,
    )
    .join("\n");

  const tocLinks = toc
    .filter((item) => item.level === 2)
    .map((item) => `<a href="#${item.id}" data-toc-link>${renderInline(item.text)}</a>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="${htmlEscape(summary)}" />
    <meta name="theme-color" content="#11110f" media="(prefers-color-scheme: dark)" />
    <meta name="theme-color" content="#eeece5" media="(prefers-color-scheme: light)" />
    <title>${htmlEscape(title)} | PicassoWeb Docs</title>
    <link rel="icon" href="../favicon.svg" type="image/svg+xml" />
    <link rel="canonical" href="https://blackridder22.github.io/PicassoWeb/guide/${page.slug}.html" />
    <link rel="alternate" type="text/markdown" href="${page.slug}.md" title="Markdown version" />
    <link rel="describedby" href="../llms.txt" type="text/plain" />
    <link rel="stylesheet" href="../styles.css" />
    <link rel="stylesheet" href="../docs.css" />
    <script src="../docs.js" defer></script>
  </head>
  <body class="docs-page">
    <a class="skip-link" href="#main">Skip to content</a>

    <header class="docs-header">
      <a class="wordmark" href="../" aria-label="PicassoWeb home"><span>Picasso</span><strong>Web</strong></a>
      <span class="docs-header-label">Documentation</span>
      <nav aria-label="Site">
        <a href="../">Landing</a>
        <a href="https://github.com/blackridder22/PicassoWeb" target="_blank" rel="noreferrer">GitHub <span aria-hidden="true">↗</span></a>
      </nav>
      <button class="docs-menu-toggle" type="button" aria-expanded="false" aria-controls="docs-sidebar" data-docs-menu>Menu</button>
    </header>

    <div class="docs-layout">
      <aside class="docs-sidebar" id="docs-sidebar">
        <p>Manual / v${htmlEscape(packageMetadata.version)}</p>
        <nav aria-label="Documentation">${navigation}</nav>
        <div class="docs-sidebar-agent">
          <span>For agents</span>
          <a href="../llms.txt">llms.txt <span aria-hidden="true">↗</span></a>
          <a href="${page.slug}.md">Raw Markdown <span aria-hidden="true">↗</span></a>
        </div>
      </aside>

      <main class="docs-main" id="main">
        <header class="docs-intro">
          <p class="eyebrow">${htmlEscape(page.eyebrow)}</p>
          <h1>${htmlEscape(title)}</h1>
          <p>${htmlEscape(summary)}</p>
          <div class="docs-actions" aria-label="Document formats">
            <a href="${page.slug}.md">View Markdown</a>
            <a href="${sourceUrl}" target="_blank" rel="noreferrer">View on GitHub <span aria-hidden="true">↗</span></a>
          </div>
        </header>

        <article class="docs-prose">${renderMarkdown(markdown)}</article>

        <nav class="docs-pagination" aria-label="Documentation pages">
          ${previous ? `<a href="${previous.slug}.html"><span>Previous</span><strong>← ${previous.label}</strong></a>` : "<span></span>"}
          ${next ? `<a href="${next.slug}.html"><span>Next</span><strong>${next.label} →</strong></a>` : "<span></span>"}
        </nav>
      </main>

      <aside class="docs-toc" aria-label="On this page">
        <p>On this page</p>
        <nav>${tocLinks}</nav>
      </aside>
    </div>
  </body>
</html>
`;
}

for (const [index, page] of pages.entries()) {
  const markdown = await readFile(page.source, "utf8");
  await writeFile(`docs/guide/${page.slug}.html`, pageTemplate(page, markdown, index));
}

console.log(`Generated ${pages.length} documentation pages from Markdown.`);
