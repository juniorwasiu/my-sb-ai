import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

// Keep process.stdout strictly reserved for JSON-RPC 2.0 responses.
// Route any stray console.log/info calls from imported modules to stderr.
const writeStdoutLine = (payload: string) => {
  process.stdout.write(`${payload}\n`);
};

console.log = (...args: unknown[]) => {
  console.error(...args);
};
console.info = (...args: unknown[]) => {
  console.error(...args);
};

/**
 * Simple zero-dependency .env.local loader.
 * Only sets environment variables that are not already defined in process.env.
 */
function loadEnvFile(filePath: string): void {
  if (!existsSync(filePath)) return;
  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch {
    return;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const cleaned = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = cleaned.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = cleaned.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) continue;

    let value = cleaned.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function resolveCandidateFile(basePath: string): string | null {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.js"),
  ];

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore invalid paths and keep trying.
    }
  }
  return null;
}

// Register TypeScript path alias (@/*) and extensionless relative import hooks
// so `node mcp/stdio-server.ts` works natively on Node 24 with zero extra packages.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = resolveCandidateFile(
        path.join(PROJECT_ROOT, specifier.slice(2)),
      );
      if (target) {
        return {
          url: pathToFileURL(target).href,
          shortCircuit: true,
        };
      }
    }

    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL?.startsWith("file:")
      ) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const target = resolveCandidateFile(path.resolve(parentDir, specifier));
        if (target) {
          return {
            url: pathToFileURL(target).href,
            shortCircuit: true,
          };
        }
      }
      throw err;
    }
  },
});

async function main(): Promise<void> {
  // Load .env.local from cwd first, then project root as fallback.
  const cwdEnv = path.resolve(process.cwd(), ".env.local");
  const rootEnv = path.join(PROJECT_ROOT, ".env.local");
  loadEnvFile(cwdEnv);
  if (rootEnv !== cwdEnv) {
    loadEnvFile(rootEnv);
  }

  const { handleMcpJsonRpc, JSON_RPC_ERRORS } = await import(
    "../lib/mcp-server"
  );

  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  // Process messages sequentially so responses stay ordered and stdin EOF waits
  // for in-flight async tool executions to finish.
  let queue: Promise<void> = Promise.resolve();

  rl.on("line", (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    queue = queue.then(async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        writeStdoutLine(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: JSON_RPC_ERRORS.PARSE_ERROR,
              message: "Parse error: invalid JSON received on stdin.",
            },
          }),
        );
        return;
      }

      try {
        const response = await handleMcpJsonRpc(parsed);
        if (response !== null) {
          writeStdoutLine(JSON.stringify(response));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error("[mcp-stdio] unhandled error:", message);
        writeStdoutLine(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: JSON_RPC_ERRORS.INTERNAL_ERROR,
              message,
            },
          }),
        );
      }
    });
  });

  rl.on("close", () => {
    queue.finally(() => {
      process.exit(0);
    });
  });
}

main().catch((err) => {
  const message = err instanceof Error ? err.stack || err.message : String(err);
  console.error("[mcp-stdio] fatal startup error:", message);
  process.exit(1);
});
