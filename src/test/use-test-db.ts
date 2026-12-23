import { testUrl } from "./test-db";

process.env.DATABASE_URL = testUrl(process.env.DATABASE_URL!);
// Values of the tests alone, so that they never depend on the local .env.
process.env.BETTER_AUTH_SECRET = "database-tests-only-0123456789-abcdef";
process.env.BETTER_AUTH_URL = "http://localhost:3004";
process.env.ENCRYPTION_KEYS = `t1:${Buffer.from("database-tests-only-32-bytes-key").toString("base64")}`;
