// Postgres connection (read-only role for the MCP server).
import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
    host: process.env.PG_HOST ?? 'postgres',
    port: Number(process.env.PG_PORT ?? 5432),
    database: process.env.PG_DB ?? 'containedai',
    user: process.env.PG_USER ?? 'containedai_ro',
    password: process.env.PG_PASSWORD ?? '',
    max: 5,
    idleTimeoutMillis: 30_000,
    // Hard cap so a runaway LLM-generated query can't hog a connection.
    statement_timeout: 15_000,
});
