// MidNote Claude connector: a Cloudflare Worker that speaks MCP. See ../README.md.
import { handle, type WorkerEnv } from "./handler";

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handle(request, env);
  },
};
