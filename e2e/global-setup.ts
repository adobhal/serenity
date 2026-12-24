import { execSync } from 'node:child_process';

export default async function globalSetup(): Promise<void> {
  const databaseUrl =
    process.env.DATABASE_URL ?? 'postgres://whrep:whrep@localhost:5432/whrep';
  const root = process.cwd();
  const env = { ...process.env, DATABASE_URL: databaseUrl };

  try {
    execSync('pnpm db:migrate', { cwd: root, env, stdio: 'inherit' });
    execSync('pnpm db:seed:sample', { cwd: root, env, stdio: 'inherit' });
  } catch (err) {
    const msg =
      '[e2e] Database migrate/seed failed. Start Postgres (see docker compose) and set DATABASE_URL.';
    if (process.env.CI) {
      throw err;
    }
    console.warn(msg);
  }
}