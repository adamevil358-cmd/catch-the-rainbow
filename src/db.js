'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  // Reuse connections between messages. The default closes them after 10 seconds of quiet,
  // which makes the next message wait for a whole new secure connection.
  idleTimeoutMillis: 4 * 60 * 1000,
  keepAlive: true,
});
pool.on('error', (err) => console.error('Database connection error:', err.message));

const query = async (sql, params) => (await pool.query(sql, params)).rows;
const migrate = () =>
  pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));

module.exports = { pool, query, migrate };
