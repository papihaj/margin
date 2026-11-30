#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { makeRoutes, startServer, checkRegularly } = require("./server");

const environment = process.env;
const resources = path.join(__dirname, "../build/windows-app");
const dataFolder = environment.MARGIN_DATA;

(async () => {
  if (!dataFolder) throw new Error("Set MARGIN_DATA to a test folder.");
  let settings = {};
  try {
    settings = JSON.parse(fs.readFileSync(path.join(dataFolder, "settings.json"), "utf8"));
  } catch {}
  const routes = makeRoutes({ environment, resources, dataFolder, extensionFolder: environment.MARGIN_EXTENSION_DIR ?? path.join(dataFolder, "extension"), fading: settings.fading !== false });
  const wanted = Number(environment.MARGIN_PORT ?? 4777);
  const server = await startServer(routes, wanted);
  routes.library.tidy();
  await routes.library.purge();
  console.log(`Margin service on http://127.0.0.1:${server.address().port}`);
  checkRegularly(routes.library, () => routes.library.purge());
})().catch((error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${environment.MARGIN_PORT ?? 4777} is already in use.` : error.message);
  process.exit(1);
});
