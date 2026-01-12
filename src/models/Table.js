import { DataTypes } from './DataTypes.js';

export class Table {
  constructor(name, schema) {
    this.name = name;
    this.schema = this.normalizeSchema(schema);
    this.data = [];
    this.autoIncrement = 1;
    this.transactionInProgress = false;
    this.transactionData = [];
  }
  
  // Create a deep clone of the table for transactions
  clone() {
    const newTable = new Table(this.name, JSON.parse(JSON.stringify(this.schema)));
    newTable.data = JSON.parse(JSON.stringify(this.data));
    newTable.autoIncrement = this.autoIncrement;
    return newTable;
  }

  // Normalize the schema to ensure all required fields are present
  normalizeSchema(schema) {
    const normalized = {
      columns: {},
      primaryKey: schema.primaryKey || null,
      indexes: schema.indexes || [],
      ...schema
    };

    // Ensure all columns have proper type definitions
    for (const [name, column] of Object.entries(schema.columns || {})) {
      normalized.columns[name] = {
        type: 'string',
        required: false,
        unique: false,
        defaultValue: undefined,
        ...(typeof column === 'string' ? { type: column } : column)
      };

      // Convert type string to DataType object
      if (typeof normalized.columns[name].type === 'string') {
        const typeName = normalized.columns[name].type.toUpperCase();
        normalized.columns[name].type = DataTypes[typeName] || DataTypes.STRING;
      }
    }

    return normalized;
  }

  // Insert a new record into the table
  insert(record, isTransaction = false) {
    if (this.transactionInProgress && !isTransaction) {
      this.transactionData.push({
        type: 'insert',
        record: { ...record }
      });
    }
    const newRecord = this.prepareRecord(record);
    this.validateRecord(newRecord);
    
    // Check for duplicate primary key
    if (this.schema.primaryKey && newRecord[this.schema.primaryKey] !== undefined) {
      const exists = this.data.some(
        item => item[this.schema.primaryKey] === newRecord[this.schema.primaryKey]
      );
      if (exists) {
        throw new Error(`Duplicate entry for primary key '${this.schema.primaryKey}'`);
      }
    }
    
    // Auto-increment primary key if not provided
    if (this.schema.primaryKey && newRecord[this.schema.primaryKey] === undefined) {
      newRecord[this.schema.primaryKey] = this.autoIncrement++;
    }
    
    // Set default values for missing required fields
    for (const [name, column] of Object.entries(this.schema.columns)) {
      if (newRecord[name] === undefined && column.defaultValue !== undefined) {
        newRecord[name] = typeof column.defaultValue === 'function'
          ? column.defaultValue()
          : column.defaultValue;
      }
    }
    
    // Validate unique constraints
    this.checkUniqueConstraints(newRecord);
    
    this.data.push(newRecord);
    return { ...newRecord };
  }

  // Update an existing record
  update(oldRecord, newRecord, isTransaction = false) {
    if (this.transactionInProgress && !isTransaction) {
      this.transactionData.push({
        type: 'update',
        oldRecord: { ...oldRecord },
        newRecord: { ...newRecord }
      });
    }
    const index = this.data.findIndex(item => this.recordsEqual(item, oldRecord));
    
    if (index === -1) {
      return false;
    }
    
    const updatedRecord = { ...this.data[index], ...newRecord };
    
    // Don't allow changing the primary key
    if (this.schema.primaryKey && 
        oldRecord[this.schema.primaryKey] !== updatedRecord[this.schema.primaryKey]) {
      throw new Error(`Cannot update primary key '${this.schema.primaryKey}'`);
    }
    
    // Validate the updated record
    this.validateRecord(updatedRecord);
    
    // Check unique constraints (excluding the current record)
    this.checkUniqueConstraints(updatedRecord, oldRecord);
    
    this.data[index] = updatedRecord;
    return true;
  }

  // Delete a record from the table
  delete(record, isTransaction = false) {
    if (this.transactionInProgress && !isTransaction) {
      this.transactionData.push({
        type: 'delete',
        record: { ...record }
      });
    }
    const index = this.data.findIndex(item => this.recordsEqual(item, record));
    
    if (index === -1) {
      return false;
    }
    
    this.data.splice(index, 1);
    return true;
  }

  // Get all records (optionally filtered)
  getData(filterFn) {
    return filterFn 
      ? this.data.filter(filterFn) 
      : [...this.data];
  }

  // Set the table data (used for loading from disk)
  setData(data) {
    this.data = Array.isArray(data) ? data : [];
    
    // Update auto-increment counter
    if (this.schema.primaryKey) {
      const maxId = this.data.reduce((max, record) => {
        const id = record[this.schema.primaryKey];
        return id > max ? id : max;
      }, 0);
      this.autoIncrement = maxId + 1;
    }
  }

  // Prepare a record by ensuring all fields are properly typed
  prepareRecord(record) {
    const prepared = {};
    
    for (const [name, value] of Object.entries(record)) {
      const column = this.schema.columns[name];
      
      if (!column) {
        // Skip unknown columns if strict mode is not enabled
        if (this.schema.strict) {
          throw new Error(`Unknown column '${name}' in table '${this.name}'`);
        }
        continue;
      }
      
      // Convert the value to the correct type
      prepared[name] = this.convertValue(value, column.type);
    }
    
    return prepared;
  }

  // Convert a value to the specified type
  convertValue(value, type) {
    if (value === null || value === undefined) {
      return value;
    }
    
    if (type === DataTypes.STRING) {
      return String(value);
    } else if (type === DataTypes.NUMBER) {
      const num = Number(value);
      if (isNaN(num)) {
        throw new Error(`Cannot convert '${value}' to number`);
      }
      return num;
    } else if (type === DataTypes.BOOLEAN) {
      return Boolean(value);
    } else if (type === DataTypes.DATE) {
      const date = new Date(value);
      if (isNaN(date.getTime())) {
        throw new Error(`Invalid date value: ${value}`);
      }
      return date;
    } else if (type === DataTypes.JSON) {
      try {
        return typeof value === 'string' ? JSON.parse(value) : value;
      } catch (e) {
        throw new Error(`Invalid JSON: ${value}`);
      }
    }
    
    return value;
  }

  // Validate a record against the schema
  validateRecord(record) {
    // Check required fields
    for (const [name, column] of Object.entries(this.schema.columns)) {
      if (column.required && record[name] === undefined) {
        throw new Error(`Field '${name}' is required`);
      }
      
      if (record[name] !== undefined) {
        // Check type
        if (column.type && !this.isValidType(record[name], column.type)) {
          throw new Error(`Invalid type for field '${name}': expected ${column.type.name}, got ${typeof record[name]}`);
        }
        
        // Check custom validators
        if (column.validate) {
          const error = column.validate(record[name], record);
          if (error) {
            throw new Error(`Validation failed for field '${name}': ${error}`);
          }
        }
      }
    }
    
    return true;
  }

  // Check if a value is of the correct type
  isValidType(value, type) {
    if (value === null || value === undefined) {
      return true;
    }
    
    if (type === DataTypes.STRING) {
      return typeof value === 'string';
    } else if (type === DataTypes.NUMBER) {
      return typeof value === 'number' && !isNaN(value);
    } else if (type === DataTypes.BOOLEAN) {
      return typeof value === 'boolean';
    } else if (type === DataTypes.DATE) {
      return value instanceof Date && !isNaN(value.getTime());
    } else if (type === DataTypes.JSON) {
      try {
        return typeof value === 'object' && value !== null;
      } catch (e) {
        return false;
      }
    }
    
    return true;
  }

  // Check unique constraints for a record
  checkUniqueConstraints(record, excludeRecord = null) {
    for (const [name, column] of Object.entries(this.schema.columns)) {
      if (column.unique && record[name] !== undefined) {
        const duplicate = this.data.some(item => {
          // Skip the record we're updating (if any)
          if (excludeRecord && this.recordsEqual(item, excludeRecord)) {
            return false;
          }
          return item[name] === record[name];
        });
        
        if (duplicate) {
          throw new Error(`Duplicate value '${record[name]}' for unique column '${name}'`);
        }
      }
    }
  }

  // Check if two records are equal based on their primary key
  recordsEqual(a, b) {
    if (this.schema.primaryKey) {
      return a[this.schema.primaryKey] === b[this.schema.primaryKey];
    }
    
    // If no primary key, compare all fields
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      if (a[key] !== b[key]) {
        return false;
      }
    }
    
    return true;
  }

  // Get the table schema as a plain object
  toJSON() {
    return {
      name: this.name,
      schema: {
        ...this.schema,
        columns: Object.fromEntries(
          Object.entries(this.schema.columns).map(([name, column]) => [
            name,
            {
              ...column,
              type: column.type.name
            }
          ])
        )
      },
      data: this.data
    };
  }

  // Create a Table instance from a JSON object
  static fromJSON(json) {
    const table = new Table(json.name, json.schema);
    table.setData(json.data || []);
    return table;
  }
}

export default Table;
