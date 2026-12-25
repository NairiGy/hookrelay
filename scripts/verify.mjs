import { spawn, spawnSync } from "node:child_process";
import console from "node:console";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, delimiter } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const npm = process.env.npm_execpath;
const nodeVersion = readFileSync(join(root, ".node-version"), "utf8").trim();
let active;
let interrupted;

function run(
  command,
  args,
  { env = process.env, capture = false, cleanup = false } = {},
) {
  if (interrupted && !cleanup) throw new Error("Verification interrupted");
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env,
      stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    active = child;
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      active = undefined;
      if (code === 0) resolve(output.trim());
      else
        reject(
          new Error(args.join(" ") + " failed (" + (signal ?? code) + ")"),
        );
    });
  });
}

function task(name, args = [], env) {
  return run(process.execPath, [npm, "run", name, "--", ...args], { env });
}

function dockerCommand() {
  const desktop = "C:/Program Files/Docker/Docker/resources/bin/docker.exe";
  const candidates =
    process.platform === "win32" && existsSync(desktop)
      ? ["docker", desktop]
      : ["docker"];
  for (const command of candidates) {
    const env =
      command === desktop
        ? {
            ...process.env,
            PATH: dirname(desktop) + delimiter + process.env.PATH,
          }
        : process.env;
    if (
      spawnSync(command, ["compose", "version"], { env, stdio: "ignore" })
        .status === 0
    ) {
      return { command, env };
    }
  }
  throw new Error(
    "Docker Compose is required. Start Docker Desktop or install Docker Compose.",
  );
}

function freeWebPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function publishedPort(output) {
  const match = /^127\.0\.0\.1:(\d+)$/u.exec(output);
  if (!match)
    throw new Error("Expected one loopback Compose port, got " + output);
  return match[1];
}

async function integration() {
  const { command, env } = dockerCommand();
  const project = "hookrelay-verify-" + randomBytes(8).toString("hex");
  const dockerEnv = {
    ...env,
    HOOKRELAY_POSTGRES_PORT: "",
    HOOKRELAY_REDIS_PORT: "",
  };
  const args = [
    "compose",
    "--env-file",
    ".env.example",
    "-f",
    "compose.yml",
    "-p",
    project,
  ];
  const compose = (steps, options = {}) =>
    run(command, [...args, ...steps], { env: dockerEnv, ...options });
  console.log("Disposable Compose project: " + project);

  let failure;
  try {
    await compose(["up", "-d", "--wait", "--wait-timeout", "90"]);
    const postgres = publishedPort(
      await compose(["port", "postgres", "5432"], { capture: true }),
    );
    const redis = publishedPort(
      await compose(["port", "redis", "6379"], { capture: true }),
    );
    const port = await freeWebPort();
    const databaseUrl =
      "postgres://hookrelay:hookrelay@127.0.0.1:" + postgres + "/hookrelay";
    const redisUrl = "redis://127.0.0.1:" + redis;
    const testEnv = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      TEST_DATABASE_URL: databaseUrl,
      TEST_REDIS_URL: redisUrl,
      APP_ORIGIN: "http://127.0.0.1:" + port,
      WEBHOOK_SECRET: randomBytes(32).toString("hex"),
      QUEUE_PREFIX: project,
      RUN_INTEGRATION: "1",
      PLAYWRIGHT_TEST_PORT: String(port),
    };
    delete testEnv.NODE_ENV;
    await task("db:migrate", [], testEnv);
    await task("test", [".integration.test.ts"], testEnv);
    await task("build", [], testEnv);
    await task("test:e2e", [], testEnv);
  } catch (error) {
    failure = error;
  } finally {
    try {
      await compose(["down", "--volumes"], { cleanup: true });
    } catch (error) {
      if (failure === undefined) failure = error;
      else
        console.error("Cleanup failed for Compose project " + project, error);
    }
  }
  if (failure !== undefined) throw failure;
}

const stop = (signal) => {
  if (interrupted) return;
  interrupted = signal;
  active?.kill(signal);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  if (!npm) throw new Error("Run this command through npm");
  if (process.versions.node !== nodeVersion)
    throw new Error("Use Node " + nodeVersion + " for verification");
  if (process.argv[2] === "unit") {
    await task("format:check");
    await task("lint");
    await task("typecheck");
    await task("test", ["--exclude", "**/*.integration.test.ts"]);
  } else if (process.argv[2] === "integration") {
    await integration();
  } else {
    throw new Error("Use npm run verify or npm run verify:integration");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (interrupted) process.exitCode = interrupted === "SIGINT" ? 130 : 143;
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
