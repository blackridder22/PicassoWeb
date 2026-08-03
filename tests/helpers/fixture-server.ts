import { createServer as createHttpServer, type Server } from "node:http";

export type FixtureResponse = string | {
  body: string | Buffer;
  contentType?: string;
  delayMs?: number;
  status?: number;
};

/** Serve a map of path -> HTML on an ephemeral localhost port. */
export async function serveFixture(pages: Record<string, FixtureResponse>): Promise<{ baseUrl: string; server: Server }> {
  const server = createHttpServer(async (request, response) => {
    const pathName = new URL(request.url ?? "/", "http://localhost").pathname;
    const entry = pages[pathName];
    if (entry === undefined) {
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const fixture = typeof entry === "string" ? { body: entry } : entry;
    if (fixture.delayMs) await new Promise((resolve) => setTimeout(resolve, fixture.delayMs));
    const inferred = pathName.endsWith(".css") ? "text/css; charset=utf-8" : pathName.endsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8";
    response.writeHead(fixture.status ?? 200, { "content-type": fixture.contentType ?? inferred }).end(fixture.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Fixture server did not bind a port.");
  return { baseUrl: `http://127.0.0.1:${address.port}`, server };
}
