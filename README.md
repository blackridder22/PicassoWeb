# Webcopy Design MCP

Webcopy Design MCP opens a website in Chromium and turns its rendered interface into structured design data for an AI client. It extracts the actual computed colors, typography, CSS variables, layout primitives, and reusable component families instead of only searching the raw source for CSS strings.

## What it extracts

- Color palette normalized to hex, with usage counts for text, backgrounds, borders, decoration, SVG fills, and strokes.
- Font families, weights, styles, type sizes, line heights, letter spacing, and representative selectors.
- CSS custom properties classified as color, typography, spacing, radius, shadow, or other tokens.
- Common border radii, box shadows, margins, padding, and gaps.
- Component families such as buttons, inputs, cards, navigation, headers, footers, modals, tabs, accordions, badges, avatars, forms, tables, heroes, and pagination.
- Detailed inspection of a chosen CSS selector, including computed styles, bounds, attributes, pseudo-elements, child structure, and a bounded HTML sample.

JavaScript-rendered pages are supported. By default, the analyzer also scrolls through the page to trigger lazy-rendered sections before extraction.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `analyze_site` | Analyze a live `http://` or `https://` website. |
| `analyze_html` | Render supplied HTML and optional CSS without making external requests. |
| `inspect_component` | Inspect the elements matching a CSS selector on a live website. |

All tools return both JSON text and MCP structured content.

## Install

Requirements: Node.js 20 or newer and Chromium dependencies supported by Playwright.

```bash
npm install
npx playwright install chromium
npm run build
```

If Chromium is already installed, skip the browser download and point the server at it:

```bash
CHROME_EXECUTABLE_PATH=/absolute/path/to/chromium npm start
```

## Connect an MCP client

Build the project, then add a stdio server to your MCP client configuration. Replace the example path with the absolute project path.

```json
{
  "mcpServers": {
    "webcopy-design": {
      "command": "node",
      "args": ["/absolute/path/to/webcopy-design-mcp/dist/index.js"]
    }
  }
}
```

During development, the client can launch the TypeScript entry point directly:

```json
{
  "mcpServers": {
    "webcopy-design-dev": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/webcopy-design-mcp/src/index.ts"]
    }
  }
}
```

The MCP server communicates over standard input/output. Diagnostic messages are written only to standard error.

## Example calls

Analyze a public site:

```json
{
  "url": "https://example.com",
  "viewportWidth": 1440,
  "viewportHeight": 900,
  "maxElements": 2500,
  "autoScroll": true
}
```

Inspect a component after the overview identifies a useful selector:

```json
{
  "url": "https://example.com",
  "selector": ".pricing-card",
  "maxMatches": 5
}
```

Analyze source supplied directly by an agent or another tool:

```json
{
  "html": "<main><article class=\"card\"><h2>Hello</h2></article></main>",
  "css": ":root{--brand:#6d5dfc}.card{padding:24px;color:var(--brand)}"
}
```

## Docker

The image uses the official Playwright runtime, so Chromium and its system libraries are already present.

```bash
docker build -t webcopy-design-mcp .
```

An MCP client can launch the container as its stdio command:

```json
{
  "mcpServers": {
    "webcopy-design": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "webcopy-design-mcp"]
    }
  }
}
```

## Security defaults

- Only HTTP and HTTPS URLs are accepted.
- Embedded URL credentials are rejected.
- Localhost, private IP ranges, link-local addresses, and reserved networks are blocked by default.
- Every browser request is checked, including redirects and subresources.
- `analyze_html` blocks external network requests.
- Input sizes, navigation time, DOM sampling, selector matches, CSS collection, and returned HTML are bounded.

For a trusted local development site, pass `"allowPrivateNetwork": true`. This should remain disabled when calls can be influenced by untrusted content.

## Development

```bash
npm run typecheck
npm test
npm run build
```

The browser integration test runs when `CHROME_EXECUTABLE_PATH` is set. The remaining tests validate CSS token extraction, URL safeguards, and the exposed MCP contract without requiring a browser.

## Practical limitations

- Authentication, cookie consent, CAPTCHAs, and anti-bot systems are not bypassed.
- Content that appears only after a user-specific interaction may require a separate browser automation step before analysis.
- Computed styles remain available when cross-origin stylesheet rules are inaccessible. Raw CSS variables are additionally recovered from readable stylesheet responses when possible.
- Component recognition is semantic and heuristic. `inspect_component` provides the exact follow-up data when a family needs closer analysis.

## License

MIT
