// Data types supported by the database
export const DataTypes = {
  // String type (variable length)
  STRING: {
    name: 'STRING',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return typeof value === 'string';
    },
    serialize: String,
    deserialize: String
  },

  // Fixed-length string (truncates if too long)
  CHAR: (length = 255) => ({
    name: `CHAR(${length})`,
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return typeof value === 'string' && value.length <= length;
    },
    serialize: (value) => String(value).substring(0, length),
    deserialize: String
  }),

  // Text type (unlimited length)
  TEXT: {
    name: 'TEXT',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return typeof value === 'string';
    },
    serialize: String,
    deserialize: String
  },

  // Integer number
  INTEGER: {
    name: 'INTEGER',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return Number.isInteger(Number(value));
    },
    serialize: Number,
    deserialize: Number
  },

  // Floating point number
  FLOAT: {
    name: 'FLOAT',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return !isNaN(Number(value));
    },
    serialize: Number,
    deserialize: Number
  },

  // Boolean (true/false)
  BOOLEAN: {
    name: 'BOOLEAN',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return typeof value === 'boolean' || 
             (typeof value === 'number' && (value === 0 || value === 1)) ||
             (typeof value === 'string' && (value.toLowerCase() === 'true' || value.toLowerCase() === 'false'));
    },
    serialize: (value) => {
      if (value === true || value === 'true' || value === 1 || value === '1') return true;
      if (value === false || value === 'false' || value === 0 || value === '0') return false;
      return Boolean(value);
    },
    deserialize: Boolean
  },

  // Date and time
  DATE: {
    name: 'DATE',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      const date = new Date(value);
      return !isNaN(date.getTime());
    },
    serialize: (value) => {
      const date = new Date(value);
      return isNaN(date.getTime()) ? null : date.toISOString();
    },
    deserialize: (value) => new Date(value)
  },

  // Date only (without time)
  DATEONLY: {
    name: 'DATEONLY',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      const date = new Date(value);
      return !isNaN(date.getTime());
    },
    serialize: (value) => {
      const date = new Date(value);
      return isNaN(date.getTime()) ? null : date.toISOString().split('T')[0];
    },
    deserialize: (value) => {
      const date = new Date(value);
      date.setUTCHours(0, 0, 0, 0);
      return date;
    }
  },

  // Time only (without date)
  TIME: {
    name: 'TIME',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      // Accepts HH:MM:SS or HH:MM format
      return /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.test(value);
    },
    serialize: (value) => {
      if (!value) return null;
      const date = new Date(`1970-01-01T${value}Z`);
      return isNaN(date.getTime()) ? null : value;
    },
    deserialize: (value) => value // Return as string in HH:MM:SS format
  },

  // JSON data
  JSON: {
    name: 'JSON',
    validate: (value) => {
      if (value === null || value === undefined) return true;
      try {
        if (typeof value === 'string') {
          JSON.parse(value);
        }
        return true;
      } catch (e) {
        return false;
      }
    },
    serialize: (value) => {
      if (value === null || value === undefined) return null;
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    deserialize: (value) => {
      if (value === null || value === undefined) return null;
      try {
        return typeof value === 'string' ? JSON.parse(value) : value;
      } catch (e) {
        return value;
      }
    }
  },

  // Enum type (one of a set of values)
  ENUM: (...values) => ({
    name: `ENUM(${values.map(v => `'${v}'`).join(',')})`,
    values: values,
    validate: (value) => {
      if (value === null || value === undefined) return true;
      return values.includes(value);
    },
    serialize: (value) => {
      if (value === null || value === undefined) return null;
      return values.includes(value) ? value : null;
    },
    deserialize: (value) => value
  })
};

// Aliases for common types
DataTypes.NUMBER = DataTypes.FLOAT;
DataTypes.INT = DataTypes.INTEGER;
DataTypes.BOOL = DataTypes.BOOLEAN;
DataTypes.DATETIME = DataTypes.DATE;
DataTypes.TIMESTAMP = DataTypes.DATE;

export default DataTypes;
