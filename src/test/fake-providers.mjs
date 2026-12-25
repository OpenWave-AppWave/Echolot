// The service `fake-providers` of compose.dev.yaml: every fake provider in one process, on one port.
import { startFake } from "./dataforseo/server.ts";
import { fakeGoogle } from "./google/server.ts";
import { fakeModels } from "./openrouter/server.ts";

const models = fakeModels();
await startFake(3009, "0.0.0.0", { "/api/v1/": models.handle, "/openrouter/": models.handle, "/google/": fakeGoogle().handle });
console.log("fake providers ready");
process.once("SIGTERM", () => process.exit(0));
