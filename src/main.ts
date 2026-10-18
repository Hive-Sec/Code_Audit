import { createApp } from "./app/bootstrap";
import { loadConfig } from "./app/config/config";

const config = loadConfig();
const app = await createApp(config);
await app.listen(config.port);
console.log(`listening on :${config.port}`);
