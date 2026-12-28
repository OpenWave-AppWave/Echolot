// The service `fake-providers` of compose.dev.yaml: every fake provider in one process, on one port.
import { fakeBing } from "./bing/server.ts";
import { fakeBotAddresses } from "./bot-addresses/server.ts";
import { startFake } from "./dataforseo/server.ts";
import { fakeGoogle } from "./google/server.ts";
import { fakeIndexNow } from "./indexnow/server.ts";
import { fakeModels } from "./openrouter/server.ts";

const models = fakeModels();
await startFake(Number(process.env.PORT ?? 3009), "0.0.0.0", { "/api/v1/": models.handle, "/openrouter/": models.handle, "/google/": fakeGoogle().handle, "/bing/": fakeBing().handle, "/indexnow/": fakeIndexNow().handle, "/bot-addresses/": fakeBotAddresses().handle });
console.log("fake providers ready");
process.once("SIGTERM", () => process.exit(0));
