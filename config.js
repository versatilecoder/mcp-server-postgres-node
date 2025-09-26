import fs from 'fs';
import path from 'path';

export class MCPConfig {
  constructor() {
    this.certificatePath = null;
    this.keyPath = null;
    this.caPath = null;
    this.apiKey = null;
    this.serverUrl = null;
  }

  // Load certificate files
  loadCertificates(certPath, keyPath, caPath = null) {
    try {
      // Only load if both cert and key are provided
      if (!certPath || !keyPath) {
        console.log('⚠️ Skipping certificate loading - both certPath and keyPath are required');
        return false;
      }

      this.certificatePath = certPath;
      this.keyPath = keyPath;
      this.caPath = caPath;

      // Validate certificate files exist
      if (!fs.existsSync(certPath)) {
        throw new Error(`Certificate file not found: ${certPath}`);
      }
      if (!fs.existsSync(keyPath)) {
        throw new Error(`Key file not found: ${keyPath}`);
      }
      if (caPath && !fs.existsSync(caPath)) {
        throw new Error(`CA file not found: ${caPath}`);
      }

      console.log('✅ Certificate files loaded successfully');
      return true;
    } catch (error) {
      console.error('❌ Error loading certificates:', error.message);
      return false;
    }
  }

  // Get certificate data for HTTPS requests
  getCertificateOptions() {
    if (!this.certificatePath || !this.keyPath) {
      return null;
    }

    const options = {
      cert: fs.readFileSync(this.certificatePath),
      key: fs.readFileSync(this.keyPath),
      rejectUnauthorized: true
    };

    if (this.caPath) {
      options.ca = fs.readFileSync(this.caPath);
    }

    return options;
  }

  // Set API key
  setApiKey(apiKey) {
    this.apiKey = apiKey;
    console.log('✅ API key configured');
  }

  // Set server URL
  setServerUrl(url) {
    this.serverUrl = url;
    console.log('✅ Server URL configured:', url);
  }

  // Get headers for authentication
  getAuthHeaders() {
    const headers = {};
    
    if (this.apiKey) {
      // Try both common header formats
      headers['x-api-key'] = this.apiKey;
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    return headers;
  }

  // Validate configuration
  isValid() {
    if (!this.serverUrl) {
      console.error('❌ Server URL not configured');
      return false;
    }

    if (!this.apiKey && (!this.certificatePath || !this.keyPath)) {
      console.error('❌ Neither API key nor certificates configured');
      return false;
    }

    return true;
  }
}
