import { FastMCP } from "fastmcp";
import { z } from "zod";
import pg from "pg";
import fs from "fs";
import path from "path";

const { Pool } = pg;

/**
 * PostgreSQL MCP Server
 * Provides comprehensive database access through MCP tools and resources
 */
class PostgreSQLMCPServer {
  constructor() {
    this.pool = null;
    this.server = new FastMCP({
      name: "PostgreSQL MCP Server",
      version: "1.0.0",
      description: "A comprehensive PostgreSQL server for Model Context Protocol"
    });
    
    this.setupTools();
    this.setupResources();
  }

  /**
   * Initialize database connection pool
   */
  async initializeDatabase(connectionConfig) {
    try {
      this.pool = new Pool({
        user: connectionConfig.user || process.env.POSTGRES_USER || 'pguser',
        host: connectionConfig.host || process.env.POSTGRES_HOST || 'localhost',
        database: connectionConfig.database || process.env.POSTGRES_DB || 'postgres',
        password: connectionConfig.password || process.env.POSTGRES_PASSWORD || 'admin',
        port: connectionConfig.port || process.env.POSTGRES_PORT || 5432,
        max: connectionConfig.maxConnections || 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 2000,
        ssl: connectionConfig.ssl || false
      });

      // Test connection
      const client = await this.pool.connect();
      await client.query('SELECT NOW()');
      client.release();
      
      console.log('✅ PostgreSQL connection established successfully');
      return true;
    } catch (error) {
      console.error('❌ Failed to connect to PostgreSQL:', error.message);
      throw error;
    }
  }

  /**
   * Setup MCP tools for database operations
   */
  setupTools() {
    // Execute SQL Query Tool
    this.server.addTool({
      name: "execute_query",
      description: "Execute a SQL query on the PostgreSQL database. Supports SELECT, INSERT, UPDATE, DELETE operations.",
      parameters: z.object({
        query: z.string().describe("The SQL query to execute"),
        params: z.array(z.any()).optional().describe("Parameters for parameterized queries"),
        readonly: z.boolean().default(false).describe("Set to true for read-only queries (SELECT)")
      }),
      execute: async (args) => {
        if (!this.pool) {
          throw new Error("Database not connected. Please initialize the connection first.");
        }

        const client = await this.pool.connect();
        try {
          // For safety, wrap non-readonly queries in a transaction
          if (!args.readonly) {
            await client.query('BEGIN');
          }

          const result = await client.query(args.query, args.params || []);
          
          if (!args.readonly) {
            await client.query('COMMIT');
          }

          return JSON.stringify({
            success: true,
            rowCount: result.rowCount,
            rows: result.rows,
            fields: result.fields?.map(field => ({
              name: field.name,
              dataTypeID: field.dataTypeID
            }))
          }, null, 2);
        } catch (error) {
          if (!args.readonly) {
            await client.query('ROLLBACK');
          }
          throw new Error(`Query execution failed: ${error.message}`);
        } finally {
          client.release();
        }
      }
    });

    // Get Table Schema Tool
    this.server.addTool({
      name: "get_table_schema",
      description: "Get detailed schema information for a specific table including columns, types, constraints, and indexes.",
      parameters: z.object({
        tableName: z.string().describe("Name of the table to inspect"),
        schemaName: z.string().default("public").describe("Schema name (default: public)")
      }),
      execute: async (args) => {
        if (!this.pool) {
          throw new Error("Database not connected. Please initialize the connection first.");
        }

        const query = `
          SELECT 
            c.column_name,
            c.data_type,
            c.is_nullable,
            c.column_default,
            c.character_maximum_length,
            c.numeric_precision,
            c.numeric_scale,
            tc.constraint_type,
            kcu.constraint_name
          FROM information_schema.columns c
          LEFT JOIN information_schema.key_column_usage kcu 
            ON c.table_name = kcu.table_name 
            AND c.column_name = kcu.column_name
            AND c.table_schema = kcu.table_schema
          LEFT JOIN information_schema.table_constraints tc 
            ON kcu.constraint_name = tc.constraint_name
            AND kcu.table_schema = tc.table_schema
          WHERE c.table_name = $1 AND c.table_schema = $2
          ORDER BY c.ordinal_position;
        `;

        const result = await this.pool.query(query, [args.tableName, args.schemaName]);
        
        if (result.rows.length === 0) {
          throw new Error(`Table '${args.schemaName}.${args.tableName}' not found`);
        }

        return JSON.stringify({
          tableName: args.tableName,
          schemaName: args.schemaName,
          columns: result.rows
        }, null, 2);
      }
    });

    // List Tables Tool
    this.server.addTool({
      name: "list_tables",
      description: "List all tables in the database with their schema information.",
      parameters: z.object({
        schemaName: z.string().optional().describe("Filter by schema name (optional)")
      }),
      execute: async (args) => {
        if (!this.pool) {
          throw new Error("Database not connected. Please initialize the connection first.");
        }

        let query = `
          SELECT 
            schemaname,
            tablename,
            tableowner,
            hasindexes,
            hasrules,
            hastriggers
          FROM pg_tables
        `;
        
        const params = [];
        if (args.schemaName) {
          query += " WHERE schemaname = $1";
          params.push(args.schemaName);
        }
        
        query += " ORDER BY schemaname, tablename";

        const result = await this.pool.query(query, params);
        
        return JSON.stringify({
          tables: result.rows,
          count: result.rowCount
        }, null, 2);
      }
    });

    // Database Statistics Tool
    this.server.addTool({
      name: "get_database_stats",
      description: "Get database statistics including table sizes, row counts, and index information.",
      parameters: z.object({
        includeSystemTables: z.boolean().default(false).describe("Include system tables in statistics")
      }),
      execute: async (args) => {
        if (!this.pool) {
          throw new Error("Database not connected. Please initialize the connection first.");
        }

        const query = `
          SELECT 
            schemaname,
            tablename,
            attname as column_name,
            n_distinct,
            correlation,
            most_common_vals,
            most_common_freqs
          FROM pg_stats
          ${args.includeSystemTables ? '' : "WHERE schemaname NOT IN ('information_schema', 'pg_catalog')"}
          ORDER BY schemaname, tablename, attname;
        `;

        const result = await this.pool.query(query);
        
        return JSON.stringify({
          statistics: result.rows,
          count: result.rowCount
        }, null, 2);
      }
    });

    // Create Table Tool
    this.server.addTool({
      name: "create_table",
      description: "Create a new table with specified columns and constraints.",
      parameters: z.object({
        tableName: z.string().describe("Name of the table to create"),
        columns: z.array(z.object({
          name: z.string(),
          type: z.string(),
          nullable: z.boolean().default(true),
          primaryKey: z.boolean().default(false),
          unique: z.boolean().default(false),
          defaultValue: z.string().optional()
        })).describe("Array of column definitions"),
        schemaName: z.string().default("public").describe("Schema name (default: public)")
      }),
      execute: async (args) => {
        if (!this.pool) {
          throw new Error("Database not connected. Please initialize the connection first.");
        }

        const columnDefs = args.columns.map(col => {
          let def = `${col.name} ${col.type}`;
          if (!col.nullable) def += ' NOT NULL';
          if (col.defaultValue) def += ` DEFAULT ${col.defaultValue}`;
          if (col.unique) def += ' UNIQUE';
          return def;
        });

        const primaryKeys = args.columns.filter(col => col.primaryKey).map(col => col.name);
        if (primaryKeys.length > 0) {
          columnDefs.push(`PRIMARY KEY (${primaryKeys.join(', ')})`);
        }

        const query = `CREATE TABLE ${args.schemaName}.${args.tableName} (${columnDefs.join(', ')})`;
        
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(query);
          await client.query('COMMIT');
          
          return JSON.stringify({
            success: true,
            message: `Table '${args.schemaName}.${args.tableName}' created successfully`,
            query: query
          }, null, 2);
        } catch (error) {
          await client.query('ROLLBACK');
          throw new Error(`Failed to create table: ${error.message}`);
        } finally {
          client.release();
        }
      }
    });

    // Connection Test Tool
    this.server.addTool({
      name: "test_connection",
      description: "Test the database connection and return connection status.",
      parameters: z.object({}),
      execute: async () => {
        if (!this.pool) {
          return JSON.stringify({
            connected: false,
            message: "Database pool not initialized"
          }, null, 2);
        }

        try {
          const client = await this.pool.connect();
          const result = await client.query('SELECT version(), current_database(), current_user, now()');
          client.release();
          
          return JSON.stringify({
            connected: true,
            connectionInfo: result.rows[0],
            poolStats: {
              totalCount: this.pool.totalCount,
              idleCount: this.pool.idleCount,
              waitingCount: this.pool.waitingCount
            }
          }, null, 2);
        } catch (error) {
          return JSON.stringify({
            connected: false,
            error: error.message
          }, null, 2);
        }
      }
    });
  }

  /**
   * Setup MCP resources for database metadata
   */
  setupResources() {
    // Database Schema Resource
    this.server.addResource({
      uri: "postgres://schema/all",
      name: "Database Schema",
      description: "Complete database schema information",
      mimeType: "application/json",
      fetch: async () => {
        if (!this.pool) {
          throw new Error("Database not connected");
        }

        const query = `
          SELECT 
            t.table_schema,
            t.table_name,
            t.table_type,
            c.column_name,
            c.data_type,
            c.is_nullable,
            c.column_default
          FROM information_schema.tables t
          LEFT JOIN information_schema.columns c 
            ON t.table_name = c.table_name 
            AND t.table_schema = c.table_schema
          WHERE t.table_schema NOT IN ('information_schema', 'pg_catalog')
          ORDER BY t.table_schema, t.table_name, c.ordinal_position;
        `;

        const result = await this.pool.query(query);
        
        // Group by table
        const tables = {};
        result.rows.forEach(row => {
          const key = `${row.table_schema}.${row.table_name}`;
          if (!tables[key]) {
            tables[key] = {
              schema: row.table_schema,
              name: row.table_name,
              type: row.table_type,
              columns: []
            };
          }
          if (row.column_name) {
            tables[key].columns.push({
              name: row.column_name,
              type: row.data_type,
              nullable: row.is_nullable === 'YES',
              default: row.column_default
            });
          }
        });

        return JSON.stringify({
          database: "PostgreSQL",
          tables: Object.values(tables)
        }, null, 2);
      }
    });

    // Connection Status Resource
    this.server.addResource({
      uri: "postgres://status",
      name: "Connection Status",
      description: "Current database connection status and pool information",
      mimeType: "application/json",
      fetch: async () => {
        if (!this.pool) {
          return JSON.stringify({
            status: "disconnected",
            message: "Database pool not initialized"
          }, null, 2);
        }

        try {
          const client = await this.pool.connect();
          const result = await client.query('SELECT current_database(), current_user, version()');
          client.release();

          return JSON.stringify({
            status: "connected",
            database: result.rows[0].current_database,
            user: result.rows[0].current_user,
            version: result.rows[0].version,
            pool: {
              totalCount: this.pool.totalCount,
              idleCount: this.pool.idleCount,
              waitingCount: this.pool.waitingCount
            }
          }, null, 2);
        } catch (error) {
          return JSON.stringify({
            status: "error",
            error: error.message
          }, null, 2);
        }
      }
    });
  }

  /**
   * Start the MCP server
   */
  async start(connectionConfig = {}, transportOptions = {}) {
    try {
      // Initialize database connection
      await this.initializeDatabase(connectionConfig);
      
      // Start the MCP server
      await this.server.start({
        transportType: transportOptions.type || "stdio",
        ...transportOptions
      });
      
      console.log('🚀 PostgreSQL MCP Server started successfully');
    } catch (error) {
      console.error('❌ Failed to start PostgreSQL MCP Server:', error);
      throw error;
    }
  }

  /**
   * Stop the server and close database connections
   */
  async stop() {
    try {
      if (this.pool) {
        await this.pool.end();
        console.log('🔌 Database connections closed');
      }
      console.log('🛑 PostgreSQL MCP Server stopped');
    } catch (error) {
      console.error('❌ Error stopping server:', error);
    }
  }
}

// Export for use as a module
export default PostgreSQLMCPServer;

// If running directly, start the server
if (import.meta.url === `file://${process.argv[1]}`) {
  const server = new PostgreSQLMCPServer();
  
  // Configuration from environment variables or defaults
  const config = {
    user: process.env.POSTGRES_USER || 'postgres',
    host: process.env.POSTGRES_HOST || 'localhost',
    database: process.env.POSTGRES_DB || 'postgres',
    password: process.env.POSTGRES_PASSWORD || '',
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
}
