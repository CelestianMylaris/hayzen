// One process per lane: Hayzen's real server plus a static server for the web build. Started by verify.mjs.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "../../../apps/server/src/server.ts";
import { seed } from "./seed.mts";

const config = JSON.parse(process.env.VERIFY_HOST ?? "null");
if (!config) throw new Error("Start this through verify.mjs.");
const { token, code, dataDir, webDir, serverPort, webPort } = config;

// A restart keeps the data, as quitting and reopening the app does.
if (config.seed && !existsSync(dataDir)) await seed(dataDir);

const server = await createServer({
  dataDir,
  port: serverPort,
  token,
  allowedOrigins: [`http://127.0.0.1:${webPort}`],
  companionAppDir: webDir,
});

const webRoot = fileURLToPath(new URL("../../../apps/web/", import.meta.url));
const { preview } = await import(
  pathToFileURL(createRequire(`${webRoot}package.json`).resolve("vite")).href
);
const web = await preview({
  configFile: false,
  root: webRoot,
  logLevel: "warn",
  build: { outDir: webDir },
  preview: { host: "127.0.0.1", port: webPort, strictPort: true },
  plugins: [
    {
      name: "verify-control",
      configurePreviewServer({ middlewares }) {
        middlewares.use("/__verify", (req, res) => {
          if (req.headers.authorization !== `Bearer ${token}`) {
            res.statusCode = 401;
            return res.end();
          }
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ pid: process.pid, code, dataDir }));
          if (req.method === "POST") setTimeout(() => void stop(), 50);
        });
      },
    },
  ],
});

async function stop() {
  await Promise.race([
    Promise.allSettled([server.close(), web.close()]),
    new Promise((done) => setTimeout(done, 4000)),
  ]);
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
console.log(`verify host ${process.pid} on ${serverPort} and ${webPort}, data ${dataDir}`);
