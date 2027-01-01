#!/usr/bin/env node
// Drives an isolated Hayzen (real server, real web build, throwaway data) in a headless browser.
// Usage: node .agents/skills/verify/verify.mjs <command> [--lane=N]   (see SKILL.md)
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const CLI_VERSION = "0.1.26";
const cliDir = join(homedir(), ".cache", "hayzen-verify", CLI_VERSION);

function fail(message) {
  console.error(`[verify] ${message}`);
  process.exit(1);
}
if (Number(process.versions.node.split(".")[0]) < 24)
  fail(`Hayzen needs Node 24 or newer; this is ${process.version} (${process.execPath}).`);

let lane = 1;
const args = process.argv.slice(2).filter((a) => {
  const m = /^--lane=(\d)$/.exec(a);
  if (m) lane = Number(m[1]);
  return !m;
});
const command = args.shift();
const root = join(tmpdir(), "hayzen-verify");
const dir = join(root, `lane${lane}`);
const paths = {
  web: join(dir, "web"),
  data: join(dir, "data"),
  log: join(dir, "host.log"),
  state: join(dir, "state.json"),
};
const serverPort = 38900 + lane;
const webPort = 5280 + lane;
const appUrl = `http://127.0.0.1:${webPort}/`;
const serverUrl = `http://127.0.0.1:${serverPort}`;

const readState = () =>
  existsSync(paths.state) ? JSON.parse(readFileSync(paths.state, "utf8")) : null;
const writeState = (state) => writeFileSync(paths.state, JSON.stringify(state, null, 2));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const answers = (port) =>
  new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => (socket.destroy(), done(true)));
    socket.once("error", () => done(false));
  });

/** Identifies the code on disk, uncommitted work included, so a stale build is noticed. */
function fingerprint() {
  const git = (...a) =>
    spawnSync("git", a, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).stdout;
  const hash = createHash("sha256");
  hash.update(git("rev-parse", "HEAD:apps", "HEAD:packages"));
  hash.update(git("diff", "HEAD", "--", "apps", "packages"));
  for (const file of git("ls-files", "-o", "--exclude-standard", "apps", "packages").split("\n"))
    if (file) hash.update(file).update(readFileSync(join(repo, file)));
  return hash.digest("hex").slice(0, 16);
}

/** The host proves it is this lane's own by answering to the lane's secret. */
async function host(state, method = "GET") {
  if (!state) return null;
  try {
    const res = await fetch(`${appUrl}__verify`, {
      method,
      headers: { authorization: `Bearer ${state.token}` },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

function build(state) {
  const vite = join(repo, "apps/web/node_modules/vite/bin/vite.js");
  if (!existsSync(vite)) fail("Dependencies are missing. Run `pnpm install` in the repo root.");
  console.log("[verify] building the web app…");
  const res = spawnSync(
    process.execPath,
    [vite, "build", "--outDir", paths.web, "--emptyOutDir", "--logLevel", "warn"],
    {
      cwd: join(repo, "apps/web"),
      encoding: "utf8",
      env: {
        ...process.env,
        VITE_HAYZEN_WS_URL: `ws://127.0.0.1:${serverPort}/rpc`,
        VITE_HAYZEN_TOKEN: state.token,
      },
    },
  );
  if (res.status !== 0) fail(`The web build failed:\n${res.stdout}${res.stderr}`);
}

async function start({ empty = false } = {}) {
  const old = readState();
  if (await host(old)) fail(`Lane ${lane} is already running. Use restart or stop.`);
  for (const port of [serverPort, webPort])
    if (await answers(port)) fail(`Port ${port} belongs to something else. Use another --lane=N.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const code = fingerprint();
  const state = old ?? {
    token: randomBytes(24).toString("hex"),
    evidence: join(
      root,
      "evidence",
      `${new Date().toISOString().replace(/[:.]/g, "-")}-lane${lane}`,
    ),
  };
  mkdirSync(state.evidence, { recursive: true });
  if (state.code !== code || !existsSync(join(paths.web, "ipad.html"))) {
    build(state);
    state.code = code;
  }
  writeState(state);
  const log = openSync(paths.log, "a");
  const child = spawn(process.execPath, ["--import", "tsx", join(here, "host.mts")], {
    cwd: join(repo, "apps/server"),
    detached: true,
    windowsHide: true,
    stdio: ["ignore", log, log],
    env: {
      ...process.env,
      VERIFY_HOST: JSON.stringify({
        token: state.token,
        code,
        dataDir: paths.data,
        webDir: paths.web,
        serverPort,
        webPort,
        seed: !empty,
      }),
    },
  });
  let exited = false;
  child.once("exit", () => (exited = true));
  child.unref();
  for (let i = 0; i < 150 && !exited; i++) {
    if (await host(state)) {
      console.log(`[verify] ready: ${appUrl}\n[verify] evidence: ${state.evidence}`);
      return;
    }
    await sleep(200);
  }
  fail(`The app did not start:\n${readFileSync(paths.log, "utf8")}`);
}

async function stopHost() {
  const state = readState();
  if (await host(state, "POST")) {
    for (let i = 0; i < 50; i++) {
      if (!(await answers(webPort)) && !(await answers(serverPort))) return;
      await sleep(100);
    }
    fail("The app did not stop.");
  }
  if (state && ((await answers(webPort)) || (await answers(serverPort))))
    fail(`Port ${webPort} or ${serverPort} is held by a process this lane does not own.`);
}

async function stop() {
  const state = readState();
  if (!state) return console.log(`[verify] lane ${lane} is not in use.`);
  for (const view of ["desktop", "phone"])
    if (state.opened?.includes(view)) cli(view, ["close"], { quiet: true });
  await stopHost();
  if (existsSync(paths.log))
    writeFileSync(join(state.evidence, "host.log"), readFileSync(paths.log));
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log(`[verify] stopped. Evidence kept: ${state.evidence}`);
}

async function doctor() {
  const state = readState();
  const info = await host(state);
  const rpc = state
    ? await fetch(`${serverUrl}/pair/status`, {
        headers: { authorization: `Bearer ${state.token}` },
        signal: AbortSignal.timeout(3000),
      }).then(
        (r) => r.ok,
        () => false,
      )
    : false;
  const checks = [
    ["app answers and belongs to this lane", info !== null],
    ["server accepts the lane's token", rpc],
    ["build matches the code on disk", info?.code === fingerprint()],
    ["data folder is the throwaway one", info?.dataDir === paths.data],
    ["browser driver installed", existsSync(join(cliDir, "node_modules"))],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (info) console.log(`     ${appUrl} pid ${info.pid}, evidence ${state.evidence}`);
  if (checks.some(([, ok]) => !ok)) process.exit(1);
}

// ── Browser ─────────────────────────────────────────────────────────────────
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    locale: "de-DE",
  },
};

function cli(view, cliArgs, { quiet = false } = {}) {
  const pkgDir = join(cliDir, "node_modules/@playwright/cli");
  if (!existsSync(pkgDir)) fail("The browser driver is missing. Run `verify.mjs setup` once.");
  const { bin } = createRequire(import.meta.url)(join(pkgDir, "package.json"));
  const entry = join(pkgDir, typeof bin === "string" ? bin : Object.values(bin)[0]);
  // Snapshots land in the working directory, so they become evidence.
  const cwd = readState()?.evidence ?? cliDir;
  const res = spawnSync(
    process.execPath,
    [entry, ...(view ? [`-s=verify${lane}-${view}`] : []), ...cliArgs],
    {
      cwd,
      stdio: quiet ? "ignore" : "inherit",
    },
  );
  return res.status ?? 1;
}

function open(view, url) {
  const state = readState();
  const config = join(dir, `${view}.json`);
  writeFileSync(
    config,
    JSON.stringify({
      browser: {
        browserName: "chromium",
        launchOptions: { headless: true },
        contextOptions: VIEWS[view],
      },
    }),
  );
  writeState({ ...state, opened: [...new Set([...(state.opened ?? []), view])] });
  return cli(view, ["open", url, `--config=${config}`]);
}

async function browser(view) {
  const state = readState();
  if (args[0] === "open") {
    if (!(await host(state))) fail(`Lane ${lane} is not running. Run start first.`);
    return open(view, args[1] ? new URL(args[1], appUrl).href : appUrl);
  }
  // An open page stays usable while the app is paused.
  if (!state?.opened?.includes(view))
    fail(`No ${view} browser is open. Run ${view === "phone" ? "pair" : "browser open"} first.`);
  return cli(view, args);
}

/** What Settings → iPad & Mobile does when it shows a QR code, then what the camera does. */
async function pair() {
  const state = readState();
  if (!(await host(state))) fail(`Lane ${lane} is not running. Run start first.`);
  const res = await fetch(`${serverUrl}/pair/grant`, {
    method: "POST",
    headers: { authorization: `Bearer ${state.token}` },
  });
  if (!res.ok) fail(`The server refused a pairing code (HTTP ${res.status}).`);
  const { code } = await res.json();
  return open("phone", `${serverUrl}/ipad/?code=${code}`);
}

function setup() {
  mkdirSync(cliDir, { recursive: true });
  writeFileSync(join(cliDir, "package.json"), '{ "private": true }');
  const npm = spawnSync(`npm install --no-audit --no-fund @playwright/cli@${CLI_VERSION}`, {
    cwd: cliDir,
    shell: true,
    stdio: "inherit",
  });
  if (npm.status !== 0) fail("Could not install the browser driver.");
  return cli(null, ["install-browser", "chromium"]);
}

const commands = {
  setup,
  start: () => start({ empty: args.includes("--empty") }),
  restart: async () => {
    if (!readState()) fail(`Lane ${lane} is not in use. Run start first.`);
    await stopHost();
    await start();
  },
  /** The computer goes offline; the browsers stay open. Restart brings it back. */
  pause: async () => {
    await stopHost();
    console.log("[verify] app stopped, data kept");
  },
  doctor,
  browser: () => browser("desktop"),
  phone: () => browser("phone"),
  pair,
  evidence: () => console.log(readState()?.evidence ?? fail(`Lane ${lane} is not in use.`)),
  stop,
};
if (!commands[command]) fail(`Commands: ${Object.keys(commands).join(", ")}`);
process.exitCode = (await commands[command]()) ?? 0;
