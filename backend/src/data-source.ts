/**
 * TypeORM CLI data source (migrations). The running app configures its own connection in
 * app.module.ts; keep the two in sync.
 *
 *   npm run migration:generate -- src/migrations/<Name>   (needs a DB at the previous schema)
 *   npm run migration:run
 *   npm run migration:revert
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { join } from 'path';
import { databaseConnection } from './common/config/database';

export default new DataSource({
  type: 'mysql',
  ...databaseConnection(),
  charset: 'utf8mb4',
  timezone: 'Z',
  entities: [join(__dirname, '**', '*.entity.{ts,js}')],
  migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
  synchronize: false,
});
