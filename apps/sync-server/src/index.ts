import { handleHealth } from "./health.ts";

export { handleHealth };

if (import.meta.main) {
  const port = Number(Bun.env.RAZORBILL_PORT ?? "8787");
  const hostname = Bun.env.RAZORBILL_HOST ?? "127.0.0.1";

  const server = Bun.serve({
    hostname,
    port,
    fetch(req) {
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/health") {
        return handleHealth("pending");
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    },
  });

  const shutdown = () => {
    void server.stop(true);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
