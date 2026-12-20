// Jest globalTeardown — stops the Testcontainers Postgres started in
// jest.global-setup.js. When the CI passthrough path was used (no container
// handle was stashed), it instead drops the per-worker databases setup cloned on
// that server, with the forced-RLS suite's database and role (#2115), so worktrees deleted later
// leave none behind (#1671).

const { dropWorkerDatabases } = require('./jest.worker-db');

module.exports = async function globalTeardown(globalConfig) {
  const container = globalThis.__LL_PG_CONTAINER__;
  if (container) {
    console.log('[jest.global-teardown] Stopping Postgres testcontainer...');
    // Testcontainers' reaper, which every run on this machine shares, removes the container soon
    // after the last run ends, so a failure here warns rather than failing a run whose tests
    // already passed (#1726).
    await container.stop().catch((err) => {
      console.warn(`[jest.global-teardown] Could not stop the Postgres testcontainer: ${err.message}`);
    });
    return;
  }
  const ownerUrl = process.env.LIFTING_TC_OWNER_DATABASE_URL;
  if (ownerUrl) {
    // A leftover database only costs disk until the next run in this checkout replaces it, so a
    // failure here warns rather than failing a run whose tests already passed.
    await dropWorkerDatabases(ownerUrl, globalConfig.maxWorkers).catch((err) => {
      console.warn(`[jest.global-teardown] Could not drop the per-worker databases: ${err.message}`);
    });
  }
};
