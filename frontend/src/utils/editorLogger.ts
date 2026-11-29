/**
 * Professional logging utility for the Unified Editor system.
 */
const logger = {
  prefix: '[UnifiedEditor]',
  
  info(message: string, data?: unknown) {
    console.log(`${this.prefix} INFO: ${message}`, data || '');
  },
  
  warn(message: string, data?: unknown) {
    console.warn(`${this.prefix} WARN: ${message}`, data || '');
  },
  
  error(message: string, data?: unknown) {
    console.error(`${this.prefix} ERROR: ${message}`, data || '');
  },
  
  debug(message: string, data?: unknown) {
    // Only log in development
    if (process.env.NODE_ENV === 'development') {
      console.log(`${this.prefix} DEBUG: ${message}`, data || '');
    }
  }
};

export default logger;
