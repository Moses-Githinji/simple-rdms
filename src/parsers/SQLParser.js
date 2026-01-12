import pkg from "node-sql-parser";
const { Parser } = pkg;
import { DataTypes } from "../models/DataTypes.js";

const parser = new Parser();

export class SQLParser {
  constructor(database) {
    this.database = database;
  }

  async parseAndExecute(sql) {
    try {
      sql = sql.trim();
      console.log("\n--- Parsing SQL ---\n", sql, "\n");

      // Handle transaction control statements
      const upperSql = sql.toUpperCase().trim();
      if (upperSql === 'BEGIN' || upperSql === 'START TRANSACTION') {
        this.database.beginTransaction();
        return { success: true, message: 'Transaction started' };
      } else if (upperSql === 'COMMIT') {
        const result = this.database.commit();
        return { success: true, message: 'Transaction committed' };
      } else if (upperSql === 'ROLLBACK') {
        const result = this.database.rollback();
        return { success: true, message: 'Transaction rolled back' };
      }

      // Parse the SQL to get the AST
      const ast = parser.astify(sql);
      console.log("--- AST ---\n", JSON.stringify(ast, null, 2), "\n");

      // Handle the parsed AST (astify returns an array for multiple statements)
      const statements = Array.isArray(ast) ? ast : [ast];
      const results = [];

      try {
        for (const statement of statements) {
          if (statement.type === "drop" && statement.keyword === "table") {
            results.push(await this.handleDrop(statement));
          } else {
            results.push(await this.handleStatement(statement));
          }
        }
      } catch (error) {
        // If in a transaction and an error occurs, rollback
        if (this.database.transactionInProgress) {
          console.error('Error in transaction, rolling back:', error.message);
          this.database.rollback();
          throw new Error(`Transaction failed: ${error.message}. Changes have been rolled back.`);
        }
        throw error;
      }

      return results.length === 1 ? results[0] : results;
    } catch (error) {
      console.error("SQL Parsing Error:", error);
      throw new Error(`SQL Error: ${error.message}`);
    }
  }

  async handleStatement(ast) {
    switch (ast.type) {
      case "select":
        return this.handleSelect(ast);
      case "insert":
        return this.handleInsert(ast);
      case "update":
        return this.handleUpdate(ast);
      case "delete":
        return this.handleDelete(ast);
      case "create":
        return this.handleCreate(ast);
      case "drop":
        return this.handleDrop(ast);
      case "alter":
        return this.handleAlter(ast);
      default:
        throw new Error(`Unsupported SQL statement type: ${ast.type}`);
    }
  }

  async handleSelect(ast) {
    try {
      // Handle JOINs if present
      if (ast.from && ast.from.length > 1) {
        return this.handleJoin(ast);
      }

      // Handle simple SELECT (no JOIN)
      const from = ast.from[0];
      const table = from.table;
      const tableAlias = from.as || table;
      const where = ast.where ? this.parseWhere(ast.where) : {};

      // Get the table data
      const tableInstance = this.database.getTable(table);
      let results = tableInstance.getData();

      // Apply WHERE clause if present
      if (Object.keys(where).length > 0) {
        results = results.filter((row) => {
          return Object.entries(where).every(([key, value]) => {
            // Handle table aliases in WHERE clause
            const [tablePart, column] = key.split('.');
            const rowKey = column || key;
            return row[rowKey] === value;
          });
        });
      }

      // Handle column selection with table aliases
      const columns = ast.columns.map((col) => {
        const getColumnName = (expr) => {
          if (expr.column) {
            return expr.table ? `${expr.table}.${expr.column}` : expr.column;
          }
          if (expr.ast) return getColumnName(expr.ast);
          return null;
        };

        if (col.as) return { name: col.as, expr: col.expr };
        if (col.expr) {
          const colName = getColumnName(col.expr);
          return { name: colName || col.expr.value, expr: col.expr };
        }
        return { name: "*", expr: null };
      });

      // Apply column selection
      if (columns[0].name !== "*") {
        results = results.map((row) => {
          const selected = {};
          columns.forEach((col) => {
            if (col.name === "*") {
              // Include all columns
              Object.entries(row).forEach(([key, value]) => {
                selected[key] = value;
              });
            } else {
              // Handle table.column format
              const [tablePart, column] = col.name.split('.');
              const sourceKey = column || col.name;
              if (row.hasOwnProperty(sourceKey)) {
                const targetKey = col.as || sourceKey;
                selected[targetKey] = row[sourceKey];
              }
            }
          });
          return selected;
        });
      }

      // Handle ORDER BY if present
      if (ast.orderby) {
        results = this.applyOrderBy(results, ast.orderby);
      }

      // Handle LIMIT if present
      if (ast.limit) {
        const limit = ast.limit.length ? parseInt(ast.limit[0].value, 10) : 10;
        const offset = ast.limit.offset
          ? parseInt(ast.limit.offset.value, 10)
          : 0;
        results = results.slice(offset, offset + limit);
      }

      return results;
    } catch (error) {
      console.error("Error in SELECT handling:", error);
      throw new Error(`Error executing SELECT: ${error.message}`);
    }
  }

  async handleInsert(ast) {
    try {
      console.log("INSERT AST:", JSON.stringify(ast, null, 2));

      const table = ast.table[0].table;
      const columns = ast.columns || [];

      // Handle VALUES clause
      if (ast.values && ast.values.type === "values") {
        const valuesList = Array.isArray(ast.values.values)
          ? ast.values.values
          : [ast.values.values];
        const results = [];

        // Get table schema for validation
        const tableSchema = this.database.getTable(table).schema.columns;
        const allColumns = Object.keys(tableSchema);

        for (const valueSet of valuesList) {
          if (!valueSet || valueSet.type !== "expr_list") {
            console.error("Unexpected value set format:", valueSet);
            throw new Error("Invalid VALUES clause format");
          }

          const record = {};
          const values = valueSet.value.map((val) => this.parseValue(val));

          // Determine target columns (explicit or all)
          const targetColumns = columns.length > 0 ? columns : allColumns;

          // Map values to columns
          targetColumns.forEach((col, i) => {
            if (i < values.length) {
              record[col] = values[i];
            } else if (tableSchema[col] && "default" in tableSchema[col]) {
              // Use default value if available
              record[col] = tableSchema[col].default;
            } else if (
              tableSchema[col] &&
              tableSchema[col].nullable !== false
            ) {
              // Use null for nullable columns
              record[col] = null;
            }
          });

          console.log("Inserting record:", record);
          results.push(await this.database.insert(table, record));
        }

        return results.length === 1 ? results[0] : results;
      }

      // Handle INSERT ... SELECT
      if (ast.select) {
        throw new Error("INSERT ... SELECT syntax is not yet supported");
      }

      console.error("Unhandled INSERT AST:", JSON.stringify(ast, null, 2));
      throw new Error("Invalid INSERT statement format");
    } catch (error) {
      console.error("Error in INSERT handling:", error);
      throw new Error(`Error executing INSERT: ${error.message}`);
    }
  }

  async handleUpdate(ast) {
    const table = ast.table[0].table;
    const updates = {};

    ast.set.forEach((set) => {
      updates[set.column] = this.parseValue(set.value);
    });

    const where = this.parseWhere(ast.where);

    return this.database.update(table, updates, where);
  }

  async handleDelete(ast) {
    const table = ast.from[0].table;
    const where = this.parseWhere(ast.where);

    return this.database.delete(table, where);
  }

  async handleCreate(ast) {
    try {
      if (ast.keyword === "table") {
        return this.handleCreateTable(ast);
      } else if (ast.keyword === "index") {
        return this.handleCreateIndex(ast);
      }
      throw new Error(`Unsupported CREATE statement: ${ast.keyword}`);
    } catch (error) {
      console.error("Error in CREATE handling:", error);
      throw new Error(`Error executing CREATE: ${error.message}`);
    }
  }

  async handleDrop(ast) {
    if (ast.keyword === "table") {
      return this.handleDropTable(ast);
    } else if (ast.keyword === "index") {
      return this.handleDropIndex(ast);
    } else {
      throw new Error(
        `Unsupported DROP statement: ${ast.keyword || "unknown"}`
      );
    }
  }

  async handleDropTable(ast) {
    try {
      console.log("DROP TABLE AST:", JSON.stringify(ast, null, 2));

      // The AST structure from node-sql-parser for DROP TABLE
      let tableName;
      let ifExists = ast.prefix === "if exists";

      // Extract table name from the AST
      if (ast.name && Array.isArray(ast.name)) {
        // Handle array of table names (for multiple table drops)
        const tableRef = ast.name[0];
        tableName =
          typeof tableRef === "object"
            ? tableRef.table || tableRef.name
            : tableRef;
      } else if (ast.name) {
        // Handle single table name
        tableName =
          typeof ast.name === "object"
            ? ast.name.table || ast.name.name
            : ast.name;
      } else {
        throw new Error(
          "Could not determine table name from DROP TABLE statement"
        );
      }

      if (!tableName) {
        console.error("Table name is empty or invalid:", ast.name);
        throw new Error("Invalid table name");
      }

      console.log(
        `Dropping table '${tableName}'${ifExists ? " with IF EXISTS" : ""}`
      );

      try {
        const result = await this.database.dropTable(tableName);
        console.log(`Successfully dropped table '${tableName}':`, result);
        return {
          success: true,
          message: `Table '${tableName}' dropped successfully`,
        };
      } catch (error) {
        if (
          ifExists &&
          (error.message.includes("does not exist") ||
            error.message.includes("not found"))
        ) {
          console.log(
            `Table '${tableName}' does not exist, skipping due to IF EXISTS`
          );
          return {
            success: true,
            message: `Table '${tableName}' does not exist, skipping`,
          };
        }
        console.error(`Error dropping table '${tableName}':`, error);
        throw new Error(
          `Failed to drop table '${tableName}': ${error.message}`
        );
      }
    } catch (error) {
      console.error("Error in DROP TABLE handling:", error);
      throw new Error(`Error executing DROP TABLE: ${error.message}`);
    }
  }

  async handleDropIndex(ast) {
    const tableName = ast.table[0].table;
    const indexName = ast.index_name;
    return this.database.dropIndex(tableName, indexName);
  }

  async handleAlter(ast) {
    return this.handleAlterTable(ast);
  }

  async handleAlterTable(ast) {
    const tableName = ast.table[0].table;
    const alterations = [];

    if (ast.expr && Array.isArray(ast.expr)) {
      ast.expr.forEach((expr) => {
        if (expr.action === "add" && expr.resource === "column") {
          alterations.push({
            type: "add_column",
            column: expr.column,
            definition: expr.definition,
          });
        }
      });
    }

    return this.database.alterTable(tableName, alterations);
  }

  async handleCreateTable(ast) {
    const tableName = ast.table[0].table;
    const schema = {
      columns: {},
      primaryKey: null,
    };

    // Process each column definition
    ast.create_definitions.forEach((column) => {
      if (column.resource === "column") {
        const columnName = column.column.column;
        const columnType = this.mapDataType(column.definition.dataType);

        schema.columns[columnName] = {
          type: columnType,
          required: column.definition.nullable === false,
          unique: column.definition.unique || false,
          default: column.definition.default
            ? this.parseValue(column.definition.default)
            : undefined,
        };

        // Check for primary key
        if (
          column.definition.primary_key ||
          column.definition.key === "PRIMARY"
        ) {
          schema.primaryKey = columnName;
        }
      }
    });

    // Check for primary key in table constraints
    const primaryKeyConstraint = ast.create_definitions.find(
      (def) =>
        def.resource === "constraint" && def.constraint_type === "PRIMARY KEY"
    );

    if (primaryKeyConstraint && primaryKeyConstraint.columns) {
      schema.primaryKey = primaryKeyConstraint.columns[0].column;
    }

    return this.database.createTable(tableName, schema);
  }

  async handleCreateIndex(ast) {
    const tableName = ast.table[0].table;
    const indexName = ast.index_name;
    const columns = ast.index_columns
      ? ast.index_columns.map((col) => col.column)
      : [ast.column.column];

    const options = {
      unique: ast.index_type === "UNIQUE",
    };

    // Create an index for each column
    const results = [];
    for (const column of columns) {
      results.push(await this.database.createIndex(tableName, column, options));
    }

    return results.length === 1 ? results[0] : results;
  }

  // Handle JOIN operations
  async handleJoin(ast) {
    const tables = {};
    const joinConditions = [];
    let currentTable = ast.from[0];
    
    // Process all JOINs
    for (let i = 1; i < ast.from.length; i++) {
      const join = ast.from[i];
      const rightTable = join.table[0].table;
      const rightAlias = join.as || rightTable;
      
      // Get table data
      const leftData = tables[currentTable.as || currentTable.table] || 
                      this.database.getTable(currentTable.table).getData();
      const rightData = this.database.getTable(rightTable).getData();
      
      // Process join conditions
      const joinType = join.join || 'INNER';
      const condition = this.parseJoinCondition(join.on);
      
      // Perform the join
      const joinedData = [];
      for (const leftRow of leftData) {
        let hasMatch = false;
        
        for (const rightRow of rightData) {
          const match = this.evaluateJoinCondition(condition, leftRow, rightRow, currentTable.as || currentTable.table, rightAlias);
          
          if (match) {
            hasMatch = true;
            const combined = { ...leftRow };
            // Add right table columns with alias prefix
            Object.entries(rightRow).forEach(([key, value]) => {
              combined[`${rightAlias}.${key}`] = value;
            });
            joinedData.push(combined);
          }
        }
        
        // Handle LEFT JOIN - include left row even if no match
        if (joinType.toUpperCase() === 'LEFT' && !hasMatch) {
          const combined = { ...leftRow };
          // Add null values for right table columns
          Object.keys(rightData[0] || {}).forEach(key => {
            combined[`${rightAlias}.${key}`] = null;
          });
          joinedData.push(combined);
        }
      }
      
      // Update current table for chained joins
      tables[rightAlias] = joinedData;
      currentTable = { table: rightTable, as: rightAlias };
    }
    
    // Apply WHERE clause if present
    let results = tables[currentTable.as || currentTable.table] || [];
    if (ast.where) {
      const where = this.parseWhere(ast.where);
      results = results.filter(row => {
        return Object.entries(where).every(([key, value]) => {
          const [tablePart, column] = key.split('.');
          const rowKey = column || key;
          return row[rowKey] === value;
        });
      });
    }
    
    return results;
  }
  
  parseJoinCondition(condition) {
    if (!condition) return null;
    
    if (condition.operator === '=' && 
        condition.left && condition.left.column && 
        condition.right && condition.right.column) {
      return {
        leftTable: condition.left.table,
        leftColumn: condition.left.column,
        rightTable: condition.right.table,
        rightColumn: condition.right.column
      };
    }
    
    return null;
  }
  
  evaluateJoinCondition(condition, leftRow, rightRow, leftTable, rightTable) {
    if (!condition) return true;
    
    const leftValue = leftRow[condition.leftColumn];
    const rightValue = rightRow[condition.rightColumn];
    
    return leftValue === rightValue;
  }

  // Helper methods
  parseWhere(whereClause) {
    if (!whereClause) return {};

    const conditions = {};

    const processCondition = (node) => {
      if (!node) return;

      // Handle simple equality condition (column = value)
      if (node.type === "binary_expr" && node.operator === "=") {
        if (node.left && node.left.column && node.right) {
          conditions[node.left.column] = this.parseValue(node.right);
        }
      }
      // Handle AND conditions
      else if (node.type === "binary_expr" && node.operator === "AND") {
        processCondition(node.left);
        processCondition(node.right);
      }
      // Handle comparison operators
      else if (
        node.type === "binary_expr" &&
        [">", "<", ">=", "<=", "!=", "<>"].includes(node.operator)
      ) {
        // For now, we'll just include these in the conditions object with a special format
        if (node.left && node.left.column && node.right) {
          const value = this.parseValue(node.right);
          conditions[`${node.left.column}_${node.operator}`] = value;
        }
      }
    };

    processCondition(whereClause);
    return conditions;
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
    } else if (valueNode.type === "column_ref") {
      return valueNode.column || valueNode.table + "." + valueNode.column;
    } else if (valueNode.value !== undefined) {
      return valueNode.value;
    }

    console.warn("Unhandled value type:", valueNode.type, valueNode);
    return null;
  }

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

  applyOrderBy(results, orderBy) {
    if (!orderBy || !Array.isArray(orderBy)) {
      return results;
    }

    return [...results].sort((a, b) => {
      for (const order of orderBy) {
        const column =
          order.expr.column || (order.expr.expr && order.expr.expr.column);
        if (!column) continue;

        const direction = order.type === "ASC" || order.type === "asc" ? 1 : -1;
        const aVal = a[column];
        const bVal = b[column];

        // Handle null/undefined values
        if (aVal === null || aVal === undefined) return direction;
        if (bVal === null || bVal === undefined) return -direction;

        // Compare values
        if (aVal < bVal) return -1 * direction;
        if (aVal > bVal) return 1 * direction;
      }
      return 0;
    });
  }
}

export default SQLParser;
