const dotenv = require('dotenv');
const path = require('path');

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });

const app = require('./app');

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, () => {
  console.log(`[KS Sentinel Gateway] Server running on http://localhost:${PORT}`);
  console.log(`[KS Sentinel Gateway] Module 0: Architecture Foundation Active`);
});

const agentWsServer = app.attachWebSocket(server);

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[KS Sentinel Gateway] Received ${signal}, shutting down gracefully...`);
  try {
    await agentWsServer.close();
    if (app.locals.authService) app.locals.authService.destroy();
    if (app.locals.agentAuthService) app.locals.agentAuthService.destroy();
    await new Promise((resolve) => server.close(() => resolve()));
  } catch (err) {
    console.error('[KS Sentinel Gateway] Error during shutdown:', err && err.message ? err.message : err);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = server;

