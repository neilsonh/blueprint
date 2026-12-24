import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";

const BRIDGE = "src-tauri/target/debug/examples/bridge";

function bridge(): Plugin {
  let child: ChildProcessWithoutNullStreams | null = null;
  const waiting: ((line: string) => void)[] = [];
  const start = () => {
    const started = spawn(BRIDGE);
    createInterface({ input: started.stdout }).on("line", (line) => waiting.shift()?.(line));
    started.on("exit", () => (child = null));
    started.on("error", () => (child = null));
    return started;
  };
  return {
    name: "blueprint-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__bridge", (request, response) => {
        const parts: Buffer[] = [];
        request.on("data", (part: Buffer) => parts.push(part));
        request.on("end", () => {
          child ??= start();
          waiting.push((line) => response.setHeader("content-type", "application/json").end(line));
          child.stdin.write(`${Buffer.concat(parts).toString()}\n`);
        });
      });
      server.httpServer?.on("close", () => child?.kill());
    },
  };
}

export default defineConfig({
  plugins: [react(), ...(process.env.BLUEPRINT_BRIDGE ? [bridge()] : [])],
  clearScreen: false,
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  worker: { format: "es" },
  build: { target: ["safari16", "chrome111"], chunkSizeWarningLimit: 2000 },
  test: { include: ["src/**/*.test.ts"] },
});
