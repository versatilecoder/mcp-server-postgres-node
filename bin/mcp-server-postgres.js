#!/usr/bin/env node

import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import PostgreSQLMCPServer from '../postgres-mcp-server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Create and start the PostgreSQL MCP Server
const server = new PostgreSQLMCPServer();

// Configuration from environment variables or defaults
const config = {
  user: process.env.POSTGRES_USER || 'pguser',
  host: process.env.POSTGRES_HOST || 'localhost',
  database: process.env.POSTGRES_DB || 'postgres',
  password: process.env.POSTGRES_PASSWORD || 'admin',
  port: parseInt(process.env.POSTGRES_PORT) || 5432,
  ssl: process.env.POSTGRES_SSL === 'true'
};

// Handle graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down PostgreSQL MCP Server...');
  await server.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Shutting down PostgreSQL MCP Server...');
  await server.stop();
  process.exit(0);
});

// Start the server
server.start(config).catch(error => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
