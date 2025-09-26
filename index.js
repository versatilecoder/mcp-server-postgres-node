import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import https from 'https';
import fs from 'fs';
import { MCPConfig } from './config.js';

class MCPCustomClient extends EventEmitter {
  constructor() {
    super();
    this.client = null;
    this.transport = null;
    this.serverProcess = null;
    this.config = new MCPConfig();
  }

  async connect(serverUrl, options = {}) {
    try {
      // Configure the client
      this.config.setServerUrl(serverUrl);
      
      if (options.apiKey) {
        this.config.setApiKey(options.apiKey);
      }
      
      if (options.certPath && options.keyPath) {
        this.config.loadCertificates(options.certPath, options.keyPath, options.caPath);
      }
      
      if (!this.config.isValid()) {
        throw new Error('Invalid configuration');
      }

      console.log('Starting MCP server process...');
      
      // Build the command arguments
      const args = [
        'mcp-remote',
        serverUrl
      ];

      // Add authentication headers
      const headers = this.config.getAuthHeaders();
      Object.entries(headers).forEach(([key, value]) => {
        args.push('--header');
        args.push(`${key}: ${value}`);
      });
      
      // Add certificate options if available
      const certOptions = this.config.getCertificateOptions();
      if (certOptions) {
        if (options.certPath) {
          args.push('--cert');
          args.push(options.certPath);
        }
        if (options.keyPath) {
          args.push('--key');
          args.push(options.keyPath);
        }
        if (options.caPath) {
          args.push('--ca');
          args.push(options.caPath);
        }
      }
      
      // Add NODE_TLS_REJECT_UNAUTHORIZED=0 for testing (not recommended for production)
      // This helps with self-signed or internal certificates
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

      console.log('Command:', 'npx', args.join(' '));

      // StdioClientTransport will handle the process spawning

      // Create transport using stdio - pass command and args to StdioClientTransport
      this.transport = new StdioClientTransport({
        command: 'npx.cmd', // Use .cmd extension for Windows
        args: args.slice(1) // Remove 'mcp-remote' as it's the first arg after npx
      });

      // Create client
      this.client = new Client({
        name: 'mcp-custom-client',
        version: '1.0.0'
      }, {
        capabilities: {
          resources: {},
          tools: {},
          prompts: {}
        }
      });

      // Connect to the server
      await this.client.connect(this.transport);
      console.log('Connected to MCP server successfully!');
      
      this.emit('connected');
      return true;
    } catch (error) {
      console.error('Connection failed:', error);
      this.emit('error', error);
      return false;
    }
  }

  async listResources() {
    if (!this.client) {
      throw new Error('Client not connected');
    }

    try {
      const response = await this.client.request({
        method: 'resources/list'
      }, {});
      
      console.log('Available resources:', JSON.stringify(response, null, 2));
      return response;
    } catch (error) {
      console.error('Failed to list resources:', error);
      throw error;
    }
  }

  async readResource(uri) {
    if (!this.client) {
      throw new Error('Client not connected');
    }

    try {
      const response = await this.client.request({
        method: 'resources/read',
        params: { uri }
      }, {});
      
      console.log('Resource content:', JSON.stringify(response, null, 2));
      return response;
    } catch (error) {
      console.error('Failed to read resource:', error);
      throw error;
    }
  }

  async listTools() {
    if (!this.client) {
      throw new Error('Client not connected');
    }

    try {
      const response = await this.client.request({
        method: 'tools/list'
      }, {});
      
      console.log('Available tools:', JSON.stringify(response, null, 2));
      return response;
    } catch (error) {
      console.error('Failed to list tools:', error);
      throw error;
    }
  }

  async callTool(name, arguments_) {
    if (!this.client) {
      throw new Error('Client not connected');
    }

    try {
      const response = await this.client.request({
        method: 'tools/call',
        params: {
          name,
          arguments: arguments_
        }
      }, {});
      
      console.log('Tool response:', JSON.stringify(response, null, 2));
      return response;
    } catch (error) {
      console.error('Failed to call tool:', error);
      throw error;
    }
  }

  async disconnect() {
    try {
      if (this.client) {
        await this.client.close();
        this.client = null;
      }
      
      if (this.transport) {
        await this.transport.close();
        this.transport = null;
      }

      if (this.serverProcess) {
        this.serverProcess.kill();
        this.serverProcess = null;
      }

      console.log('Disconnected from MCP server');
      this.emit('disconnect');
    } catch (error) {
      console.error('Error during disconnect:', error);
    }
  }

  // Method to test connection without full MCP setup
  async testConnection() {
    if (!this.config.isValid()) {
      throw new Error('Configuration not valid');
    }

    return new Promise((resolve, reject) => {
      const url = new URL(this.config.serverUrl);
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'GET',
        headers: this.config.getAuthHeaders(),
        timeout: 10000
      };

      // Add certificate options if available
      const certOptions = this.config.getCertificateOptions();
      if (certOptions) {
        Object.assign(options, certOptions);
      }

      const req = https.request(options, (res) => {
        console.log(`Status: ${res.statusCode}`);
        console.log(`Headers:`, res.headers);
        
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        
        res.on('end', () => {
          if (res.statusCode === 200 || res.statusCode === 101) {
            resolve({ success: true, status: res.statusCode, data });
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data}`));
          }
        });
      });

      req.on('error', (error) => {
        reject(error);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });

      req.end();
    });
  }
}

export default MCPCustomClient;
