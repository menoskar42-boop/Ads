import app from "./app";
import { logger } from "./lib/logger";
import { startScheduledMessageWorker } from "./lib/scheduled-message-worker";
import { startAiReminderWorker } from "./lib/messenger-ai-reminders";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  void startScheduledMessageWorker().catch((error) => {
    logger.error({ err: error }, "Could not start scheduled message worker");
  });
  void startAiReminderWorker().catch((error) => {
    logger.error({ err: error }, "Could not start Oscar AI reminder worker");
  });
});
