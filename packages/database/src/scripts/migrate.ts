import { createDb } from '../client';
import { runMigrations } from '../migrate';

const url = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:54329/bms';
const { db, close } = createDb(url, { max: 1 });
try {
  await runMigrations(db);
  console.log('Migrations applied');
} finally {
  await close();
}
