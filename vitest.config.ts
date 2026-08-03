import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Several integration suites use fixed SQLite fixture paths; serialize files
    // so encrypted webhook/database fixtures cannot race across workers.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DISCORD_TOKEN: 'test-token',
      HOME_GUILD_ID: '123456789012345678',
      VENOM_INTERNAL_GUILD_IDS: '',
      VENOM_ENTITLEMENT_MODE: 'off',
    },
  },
  plugins: [
    tsconfigPaths({
      projects: ['./tsconfig.typecheck.json'],
    }),
  ],
});