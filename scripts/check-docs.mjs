import { access, readFile, readdir } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";

const siteRoot = resolve("docs");

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? filesUnder(path) : [path];
    }),
  );
  return nested.flat();
}

const files = await filesUnder(siteRoot);
const htmlFiles = files.filter((file) => extname(file) === ".html");
const errors = [];

for (const file of htmlFiles) {
  const html = await readFile(file, "utf8");
  if (!html.includes('rel="describedby"')) errors.push(`${file}: missing llms.txt discovery link`);
  if (!html.includes('rel="alternate"') || !html.includes('type="text/markdown"')) {
    errors.push(`${file}: missing Markdown alternate link`);
  }

  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const reference = match[1];
    if (/^(?:https?:|mailto:|data:|#)/.test(reference)) continue;
    const clean = reference.split(/[?#]/, 1)[0];
    const target = resolve(dirname(file), clean || ".");
    const candidate = clean.endsWith("/") ? join(target, "index.html") : target;
    try {
      await access(candidate);
    } catch {
      errors.push(`${file}: missing local reference ${reference}`);
    }
  }
}

for (const markdown of files.filter((file) => file.includes("/guide/") && extname(file) === ".md")) {
  const html = markdown.replace(/\.md$/, ".html");
  try {
    await access(html);
    const [markdownSource, htmlSource] = await Promise.all([readFile(markdown, "utf8"), readFile(html, "utf8")]);
    if (/^\|.+\|\n\|(?:\s*:?-{3,}:?\s*\|)+$/m.test(markdownSource) && !htmlSource.includes("<table>")) {
      errors.push(`${html}: Markdown table was not rendered as HTML`);
    }
  } catch {
    errors.push(`${markdown}: missing generated HTML counterpart`);
  }
}

const llms = await readFile(join(siteRoot, "llms.txt"), "utf8");
if (!llms.startsWith("# PicassoWeb MCP\n\n> ")) errors.push("docs/llms.txt: must start with project H1 and summary blockquote");
if ((llms.match(/^# /gm) ?? []).length !== 1) errors.push("docs/llms.txt: must contain exactly one H1");
for (const section of llms.split(/^## /m).slice(1)) {
  const entries = section.split("\n").slice(1).filter((line) => line.trim());
  if (entries.some((line) => !/^- \[[^\]]+\]\(https?:\/\/[^)]+\)(?:: .+)?$/.test(line))) {
    errors.push("docs/llms.txt: H2 sections must contain only Markdown link lists");
  }
}
if (!llms.includes("raw.githubusercontent.com/blackridder22/PicassoWeb/main/")) {
  errors.push("docs/llms.txt: missing raw GitHub source links");
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${htmlFiles.length} HTML pages, Markdown counterparts, and llms.txt.`);
}
