import { testUrl } from "./test-db";

process.env.DATABASE_URL = testUrl(process.env.DATABASE_URL!);
// Values of the tests alone, so that they never depend on the local .env.
process.env.BETTER_AUTH_SECRET = "database-tests-only-0123456789-abcdef";
process.env.BETTER_AUTH_URL = "http://localhost:3004";
// A port nothing listens on: a test that forgets its fake fails instead of reaching the provider.
process.env.DATAFORSEO_TEST_URL = "http://127.0.0.1:9";
delete process.env.DATAFORSEO_LOGIN;
delete process.env.DATAFORSEO_PASSWORD;
process.env.GOOGLE_TEST_URL = "http://127.0.0.1:9";
delete process.env.GOOGLE_SERVICE_ACCOUNT;
delete process.env.GOOGLE_OAUTH_CLIENT_ID;
delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
process.env.BING_TEST_URL = "http://127.0.0.1:9";
process.env.INDEXNOW_TEST_URL = "http://127.0.0.1:9";
process.env.BOT_ADDRESSES_TEST_URL = "http://127.0.0.1:9";
process.env.ENCRYPTION_KEYS = `t1:${Buffer.from("database-tests-only-32-bytes-key").toString("base64")}`;
