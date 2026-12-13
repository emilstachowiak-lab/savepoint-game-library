// public/_routes.json limits this catch-all to the API. The worker keeps the legacy /api/games.php URL.
export { onRequest } from '../backend/worker.mjs';
