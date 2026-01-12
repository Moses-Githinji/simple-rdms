import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import Table from "../models/Table.js";
import { DataTypes } from "../models/DataTypes.js";
import SQLParser from "../parsers/SQLParser.js";

// ES Modules fix for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class Database {
  constructor(name, options = {}) {
    this.name = name;
    this.tables = new Map();
    this.indexes = new Map();
    this.options = {
      storagePath: "./data",
      autoSave: true,
      ...options,
    };
    
    // Transaction state
    this.transactionInProgress = false;
    this.transactionData = {
      tables: new Map(),
      indexes: new Map(),
      operations: []
    };

    // Create storage directory if it doesn't exist
    if (!fs.existsSync(this.options.storagePath)) {
      fs.mkdirSync(this.options.storagePath, { recursive: true });
    }

    this.parser = new SQLParser(this);
    this.loadSchema();
  }

  // Transaction management
  beginTransaction() {
    if (this.transactionInProgress) {
      throw new Error('A transaction is already in progress');
    }
    
    this.transactionInProgress = true;
    this.transactionData = {
      tables: new Map(),
      indexes: new Map(),
      operations: []
    };
    
    // Take a snapshot of the current state
    this.tables.forEach((table, name) => {
      this.transactionData.tables.set(name, table.clone());
    });
    
    this.indexes.forEach((index, name) => {
      this.transactionData.indexes.set(name, new Map(index));
    });
    
    return true;
  }
  
  commit() {
    if (!this.transactionInProgress) {
      throw new Error('No transaction in progress');
    }
    
    // Clear transaction state
    this.transactionInProgress = false;
    this.transactionData = {
      tables: new Map(),
      indexes: new Map(),
      operations: []
    };
    
    return true;
  }
  
  rollback() {
    if (!this.transactionInProgress) {
      throw new Error('No transaction in progress');
    }
    
    // Restore original state
    this.tables = this.transactionData.tables;
    this.indexes = this.transactionData.indexes;
    
    // Clear transaction state
    this.transactionInProgress = false;
    this.transactionData = {
      tables: new Map(),
      indexes: new Map(),
      operations: []
    };
    
    return true;
  }
  
  // Create a new table with the given schema
  createTable(tableName, schema) {
    // Log operation for transaction
    if (this.transactionInProgress) {
      this.transactionData.operations.push({
        type: 'createTable',
        tableName,
        schema: JSON.parse(JSON.stringify(schema))
      });
    }
    console.log(
      `Creating table '${tableName}' with schema:`,
      JSON.stringify(schema, null, 2)
    );

    if (this.tables.has(tableName)) {
      throw new Error(`Table '${tableName}' already exists`);
    }

    const table = new Table(tableName, schema);
    this.tables.set(tableName, table);
    this.indexes.set(tableName, new Map());

    // Create index for primary key
    if (schema.primaryKey) {
      console.log(`Creating primary key index on '${schema.primaryKey}'`);
      this.createIndex(tableName, schema.primaryKey, { unique: true });
    }

    // Create indexes for unique fields
    for (const [column, def] of Object.entries(schema.columns)) {
      if (def.unique) {
        console.log(`Creating unique index on '${column}'`);
        this.createIndex(tableName, column, { unique: true });
      }
    }

    if (this.options.autoSave) this.saveSchema();
    return table;
  }

  // Drop an existing table
  dropTable(tableName) {
    console.log(`Attempting to drop table '${tableName}'`);

    if (!tableName) {
      throw new Error("Table name is required");
    }
    
    // Log operation for transaction
    if (this.transactionInProgress) {
      const table = this.tables.get(tableName);
      if (!table) {
        if (this.transactionData.operations.some(op => op.type === 'createTable' && op.tableName === tableName)) {
          // If table was created in this transaction, just remove the create operation
          this.transactionData.operations = this.transactionData.operations.filter(
            op => !(op.type === 'createTable' && op.tableName === tableName)
          );
          return true;
        }
        throw new Error(`Table '${tableName}' does not exist`);
      }
      
      this.transactionData.operations.push({
        type: 'dropTable',
        tableName,
        table: table.toJSON()
      });
    }

    if (!this.tables.has(tableName)) {
      console.log(`Table '${tableName}' does not exist, nothing to drop`);
      return true; // Return success if table doesn't exist (idempotent operation)
    }

    try {
      // Remove from tables map
      this.tables.delete(tableName);
      console.log(`Removed '${tableName}' from tables map`);

      // Remove from indexes
      this.indexes.delete(tableName);
      console.log(`Removed '${tableName}' from indexes`);

      // Remove table data file if it exists
      const dataFile = this.getTableDataPath(tableName);
      try {
        if (fs.existsSync(dataFile)) {
          fs.unlinkSync(dataFile);
          console.log(`Removed data file: ${dataFile}`);
        }
      } catch (error) {
        console.warn(
          `Warning: Could not remove data file ${dataFile}:`,
          error.message
        );
        // Continue even if file removal fails
      }

      if (this.options.autoSave) {
        this.saveSchema();
        console.log("Schema saved");
      }

      console.log(`Successfully dropped table '${tableName}'`);
      return true;
    } catch (error) {
      console.error(`Error dropping table '${tableName}':`, error);
      throw new Error(`Failed to drop table '${tableName}': ${error.message}`);
    }
  }

  // Insert a new record into a table
  insert(tableName, record) {
    const table = this.getTable(tableName);
    const result = table.insert(record);

    // Log operation for transaction
    if (this.transactionInProgress) {
      this.transactionData.operations.push({
        type: 'insert',
        tableName,
        record: { ...record }
      });
    }

    // Update indexes
    if (result && this.indexes.has(tableName)) {
      const tableIndexes = this.indexes.get(tableName);
      for (const [column, index] of tableIndexes) {
        const key = record[column];
        if (key !== undefined) {
          if (!index.has(key)) {
            index.set(key, []);
          }
          index.get(key).push(record);
        }
      }
    }

    if (this.options.autoSave) this.saveTableData(tableName);
    return result;
  }

  // Select records from a table with optional conditions
  select(tableName, conditions = {}) {
    const table = this.getTable(tableName);
    let results = table.getData();

    // Apply WHERE conditions
    if (Object.keys(conditions).length > 0) {
      results = results.filter((record) => {
        return Object.entries(conditions).every(([key, value]) => {
          // Handle comparison operators
          if (typeof value === "object" && value !== null) {
            const [op, val] = Object.entries(value)[0];
            switch (op) {
              case "$eq":
                return record[key] === val;
              case "$ne":
                return record[key] !== val;
              case "$gt":
                return record[key] > val;
              case "$gte":
                return record[key] >= val;
              case "$lt":
                return record[key] < val;
              case "$lte":
                return record[key] <= val;
              case "$in":
                return Array.isArray(val) && val.includes(record[key]);
              case "$nin":
                return Array.isArray(val) && !val.includes(record[key]);
              case "$like":
                const regex = new RegExp(val.replace("%", ".*"));
                return regex.test(record[key]);
              default:
                return true;
            }
          }
          return record[key] === value;
        });
      });
    }

    return results;
  }

  // Update records in a table
  update(tableName, updates, conditions = {}) {
    const table = this.getTable(tableName);
    const results = this.select(tableName, conditions);
    const updated = [];

    // Log operation for transaction
    if (this.transactionInProgress) {
      this.transactionData.operations.push({
        type: 'update',
        tableName,
        updates: { ...updates },
        conditions: { ...conditions },
        affectedRows: results.length
      });
    }

    // Update each matching record
    for (const record of results) {
      const updatedRecord = { ...record, ...updates };
      if (table.update(record, updatedRecord)) {
        updated.push(updatedRecord);
      }
    }

    if (updated.length > 0 && this.options.autoSave) {
      this.saveTableData(tableName);
    }

    return updated;
  }

  // Delete records from a table
  delete(tableName, conditions = {}) {
    const table = this.getTable(tableName);
    const results = this.select(tableName, conditions);
    let deleted = 0;

    // Log operation for transaction
    if (this.transactionInProgress) {
      this.transactionData.operations.push({
        type: 'delete',
        tableName,
        conditions: { ...conditions },
        affectedRows: results.length,
        records: results.map(r => ({ ...r }))
      });
    }

    // Delete each matching record
    for (const record of results) {
      if (table.delete(record)) {
        deleted++;
      }
    }

    if (deleted > 0 && this.options.autoSave) {
      this.saveTableData(tableName);
    }

    return deleted;
  }

  // Create an index on a column
  createIndex(tableName, column, options = {}) {
    const table = this.getTable(tableName);

    if (!table.schema.columns[column]) {
      throw new Error(
        `Column '${column}' does not exist in table '${tableName}'`
      );
    }

    if (!this.indexes.has(tableName)) {
      this.indexes.set(tableName, new Map());
    }

    const tableIndexes = this.indexes.get(tableName);

    if (tableIndexes.has(column)) {
      if (!options.force) {
        throw new Error(`Index already exists for column '${column}'`);
      }
      // Rebuild the index
      tableIndexes.delete(column);
    }

    // Create new index
    const index = new Map();
    const data = table.getData();

    for (const record of data) {
      const key = record[column];
      if (key !== undefined) {
        if (!index.has(key)) {
          index.set(key, []);
        }
        index.get(key).push(record);
      }
    }

    tableIndexes.set(column, index);
    return index;
  }

  // Drop an index
  dropIndex(tableName, column) {
    if (!this.tables.has(tableName)) {
      throw new Error(`Table '${tableName}' does not exist`);
    }

    const tableIndexes = this.indexes.get(tableName);
    if (!tableIndexes || !tableIndexes.has(column)) {
      throw new Error(`No index found for column '${column}'`);
    }

    return tableIndexes.delete(column);
  }

  // Execute a raw SQL query
  async execute(sql) {
    try {
      return await this.parser.parseAndExecute(sql);
    } catch (error) {
      console.error("Error executing SQL:", error);
      throw error;
    }
  }

  // Get a table by name
  getTable(tableName) {
    const table = this.tables.get(tableName);
    if (!table) {
      throw new Error(`Table '${tableName}' does not exist`);
    }
    return table;
  }

  // Save the database schema to disk
  saveSchema() {
    const schema = {
      name: this.name,
      tables: {},
      options: this.options,
    };

    for (const [name, table] of this.tables) {
      schema.tables[name] = table.toJSON();
    }

    const schemaFile = path.join(
      this.options.storagePath,
      `${this.name}.schema.json`
    );
    fs.writeFileSync(schemaFile, JSON.stringify(schema, null, 2));
  }

  // Load the database schema from disk
  loadSchema() {
    const schemaFile = path.join(
      this.options.storagePath,
      `${this.name}.schema.json`
    );

    if (!fs.existsSync(schemaFile)) {
      return false;
    }

    try {
      const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
      this.name = schema.name;
      this.options = { ...this.options, ...schema.options };

      // Recreate tables
      for (const [name, tableData] of Object.entries(schema.tables)) {
        const table = Table.fromJSON(tableData);
        this.tables.set(name, table);

        // Rebuild indexes
        this.indexes.set(name, new Map());
        if (table.schema.primaryKey) {
          this.createIndex(name, table.schema.primaryKey, { unique: true });
        }

        // Load table data
        this.loadTableData(name);
      }

      return true;
    } catch (error) {
      console.error("Error loading schema:", error);
      return false;
    }
  }

  // Save table data to disk
  saveTableData(tableName) {
    const table = this.getTable(tableName);
    const dataFile = this.getTableDataPath(tableName);
    fs.writeFileSync(dataFile, JSON.stringify(table.getData(), null, 2));
  }

  // Load table data from disk
  loadTableData(tableName) {
    const dataFile = this.getTableDataPath(tableName);

    if (fs.existsSync(dataFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(dataFile, "utf8"));
        const table = this.getTable(tableName);
        table.setData(data);
        return true;
      } catch (error) {
        console.error(`Error loading data for table '${tableName}':`, error);
        return false;
      }
    }
    return false;
  }

  // Get the path to a table's data file
  getTableDataPath(tableName) {
    return path.join(
      this.options.storagePath,
      `${this.name}.${tableName}.data.json`
    );
  }

  // Alter a table (add columns, etc.)
  alterTable(tableName, alterations) {
    const table = this.getTable(tableName);
    for (const alt of alterations) {
      if (alt.type === "add_column") {
        const colName = alt.column.column;
        const colType = this.mapDataType(alt.definition.dataType);
        const colDef = {
          type: colType,
          required: alt.definition.nullable === false,
          unique: alt.definition.unique || false,
          default: alt.definition.default
            ? this.parseValue(alt.definition.default)
            : undefined,
        };
        table.schema.columns[colName] = colDef;
        // Add to existing data
        const data = table.getData();
        data.forEach((record) => {
          if (!(colName in record)) {
            record[colName] = colDef.default || null;
          }
        });
      }
    }
    if (this.options.autoSave) this.saveSchema();
    return true;
  }

  // Helper methods
  mapDataType(type) {
    const typeMap = {
      int: DataTypes.INTEGER,
      integer: DataTypes.INTEGER,
      float: DataTypes.FLOAT,
      double: DataTypes.FLOAT,
      decimal: DataTypes.FLOAT,
      varchar: DataTypes.STRING,
      text: DataTypes.TEXT,
      boolean: DataTypes.BOOLEAN,
      date: DataTypes.DATE,
      datetime: DataTypes.DATE,
      timestamp: DataTypes.DATE,
      json: DataTypes.JSON,
    };
    return typeMap[type.toLowerCase()] || DataTypes.STRING;
  }

  parseValue(valueNode) {
    if (!valueNode) return null;
    if (valueNode.type === "number") {
      return parseFloat(valueNode.value);
    } else if (
      valueNode.type === "single_quote_string" ||
      valueNode.type === "double_quote_string"
    ) {
      return valueNode.value;
    } else if (valueNode.type === "bool") {
      return valueNode.value === "true" || valueNode.value === true;
    } else if (valueNode.type === "null") {
      return null;
    } else if (valueNode.type === "identifier") {
      return valueNode.name || valueNode.value;
    } else if (valueNode.value !== undefined) {
      return valueNode.value;
    }
    console.warn("Unhandled value type:", valueNode.type, valueNode);
    return null;
  }

  // Get database info
  getInfo() {
    return {
      name: this.name,
      tables: Array.from(this.tables.keys()),
      tableCount: this.tables.size,
      options: this.options,
    };
  }
}
