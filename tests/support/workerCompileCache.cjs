const { enableCompileCache } = require("node:module");
const { join } = require("node:path");

// Preloaded into Vitest workers only. Calling the API instead of exporting
// NODE_COMPILE_CACHE keeps it out of the processes that tests start.
enableCompileCache(join(__dirname, "..", "..", "node_modules", ".cache", "vitest-compile"));
