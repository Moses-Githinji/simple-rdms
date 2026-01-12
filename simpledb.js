// simpledb.js - Simple In-Memory RDBMS
const fs = require("fs");
const readline = require("readline");

class SimpleDB {
  constructor(dbPath = "simpledb.json") {
    this.dbPath = dbPath;
    this.tables = new Map();
    this.indexes = new Map();
    this.load();
  }

  load() {
    if (fs.existsSync(this.dbPath)) {
      const data = JSON.parse(fs.readFileSync(this.dbPath, "utf8"));
      for (const [name, tableData] of Object.entries(data.tables)) {
        const table = {
          ...tableData,
          schema: new Map(Object.entries(tableData.schema)),
        };
        this.tables.set(name, table);
      }
      this.rebuildAllIndexes();
    }
  }

  save() {
    const data = { tables: {} };
    for (const [name, table] of this.tables) {
      data.tables[name] = {
        ...table,
        schema: Object.fromEntries(table.schema),
      };
    }
    fs.writeFileSync(this.dbPath, JSON.stringify(data, null, 2));
  }

  rebuildAllIndexes() {
    for (const [tableName] of this.tables) {
      this.indexes.set(tableName, new Map());
      const table = this.tables.get(tableName);
      for (const col of table.schema.keys()) {
        this.createIndex(tableName, col);
      }
    }
  }

  // CREATE TABLE users (id NUMBER PRIMARY KEY, name STRING UNIQUE, age NUMBER);
  createTable(sql) {
    const match = sql.match(/CREATE TABLE (\w+)\s*\((.+)\)/i);
    if (!match) throw new Error("Invalid CREATE TABLE syntax");

    const name = match[1];
    const colsStr = match[2];
    const columns = colsStr.split(",").map((c) => c.trim());

    const schema = new Map();
    let primaryKey = null;
    const uniqueKeys = new Set();

    for (const colDef of columns) {
      const [colName, typeRaw, ...constraints] = colDef.split(/\s+/);
      const type = typeRaw.toUpperCase() === "NUMBER" ? "number" : "string";
      schema.set(colName, { type });

      const constraintStr = constraints.join(" ").toUpperCase();
      if (constraintStr.includes("PRIMARY KEY")) primaryKey = colName;
      if (constraintStr.includes("UNIQUE")) uniqueKeys.add(colName);
    }

    this.tables.set(name, { schema, primaryKey, uniqueKeys, data: [] });
    this.indexes.set(name, new Map());
    this.save();
    return `Table ${name} created`;
  }

  // CREATE INDEX ON users (age);
  createIndex(tableName, colName) {
    if (!this.tables.has(tableName)) throw new Error("Table not found");
    if (!this.tables.get(tableName).schema.has(colName))
      throw new Error("Column not found");

    const idx = new Map();
    const data = this.tables.get(tableName).data;
    data.forEach((row, i) => {
      const val = row[colName];
      if (!idx.has(val)) idx.set(val, []);
      idx.get(val).push(i);
    });

    const tableIndexes = this.indexes.get(tableName);
    tableIndexes.set(colName, idx);
    return `Index created on ${tableName}.${colName}`;
  }

  // INSERT INTO users VALUES (1, 'Alice', 30);
  insert(sql) {
    const match = sql.match(/INSERT INTO (\w+)\s*VALUES\s*\((.+)\)/i);
    if (!match) throw new Error("Invalid INSERT");

    const tableName = match[1];
    if (!this.tables.has(tableName)) throw new Error("Table not found");

    const table = this.tables.get(tableName);
    const valuesStr = match[2]
      .split(",")
      .map((v) => v.trim().replace(/^['"]|['"]$/g, ""));
    const row = {};

    let i = 0;
    for (const [col, { type }] of table.schema) {
      let val = valuesStr[i++];
      if (type === "number") val = Number(val);
      row[col] = val;
    }

    // Check PK & UK
    if (
      table.primaryKey &&
      table.data.some((r) => r[table.primaryKey] === row[table.primaryKey])
    ) {
      throw new Error("Primary key violation");
    }
    for (const uk of table.uniqueKeys) {
      if (table.data.some((r) => r[uk] === row[uk])) {
        throw new Error("Unique key violation");
      }
    }

    const rowIndex = table.data.push(row) - 1;

    // Update indexes
    const tableIdx = this.indexes.get(tableName);
    for (const [col, idx] of tableIdx) {
      const val = row[col];
      if (!idx.has(val)) idx.set(val, []);
      idx.get(val).push(rowIndex);
    }

    this.save();
    return "Inserted";
  }

  // SELECT * FROM users WHERE age = 30
  // SELECT * FROM users JOIN orders ON users.id = orders.user_id
  select(sql) {
    if (sql.toUpperCase().includes("JOIN")) return this.join(sql);

    const match = sql.match(
      /SELECT\s+\*\s+FROM\s+(\w+)(?:\s+WHERE\s+(\w+)\s*=\s*(.+))?/i
    );
    if (!match) throw new Error("Invalid SELECT");

    const tableName = match[1];
    if (!this.tables.has(tableName)) throw new Error("Table not found");

    let result = this.tables.get(tableName).data.slice();

    if (match[2]) {
      const col = match[2];
      let val = match[3].trim().replace(/^['"]|['"]$/g, "");
      if (!isNaN(val)) val = Number(val);

      const tableIdx = this.indexes.get(tableName);
      if (tableIdx.has(col)) {
        const idx = tableIdx.get(col);
        const indices = idx.get(val) || [];
        result = indices.map((i) => this.tables.get(tableName).data[i]);
      } else {
        result = result.filter((row) => row[col] === val);
      }
    }

    return result;
  }

  // Simple inner equi-join
  join(sql) {
    const match = sql.match(
      /SELECT\s+\*\s+FROM\s+(\w+)\s+JOIN\s+(\w+)\s+ON\s+(\w+)\.(\w+)\s*=\s*(\w+)\.(\w+)/i
    );
    if (!match) throw new Error("Invalid JOIN");

    const [_, t1, t2, leftTable, leftCol, rightTable, rightCol] = match;
    if (leftTable !== t1 || rightTable !== t2)
      throw new Error("Table mismatch");

    const data1 = this.tables.get(t1).data;
    const data2 = this.tables.get(t2).data;
    const result = [];

    const idx = this.indexes.get(t1)?.get(leftCol);
    if (idx) {
      data2.forEach((row2) => {
        const val = row2[rightCol];
        (idx.get(val) || []).forEach((i) => {
          const row1 = data1[i];
          result.push({ ...row1, ...row2 });
        });
      });
    } else {
      // Brute force
      for (const row1 of data1) {
        for (const row2 of data2) {
          if (row1[leftCol] === row2[rightCol]) {
            result.push({ ...row1, ...row2 });
          }
        }
      }
    }

    return result;
  }

  // UPDATE users SET name = 'Bob' WHERE id = 1
  update(sql) {
    const match = sql.match(
      /UPDATE\s+(\w+)\s+SET\s+(\w+)\s*=\s*(.+)\s+WHERE\s+(\w+)\s*=\s*(.+)/i
    );
    if (!match) throw new Error("Invalid UPDATE");

    const [_, tableName, setCol, setValRaw, whereCol, whereValRaw] = match;
    const table = this.tables.get(tableName);
    if (!table) throw new Error("Table not found");

    let setVal = setValRaw.trim().replace(/^['"]|['"]$/g, "");
    if (!isNaN(setVal)) setVal = Number(setVal);

    let whereVal = whereValRaw.trim().replace(/^['"]|['"]$/g, "");
    if (!isNaN(whereVal)) whereVal = Number(whereVal);

    let count = 0;
    table.data.forEach((row) => {
      if (row[whereCol] === whereVal) {
        row[setCol] = setVal;
        count++;
      }
    });

    this.rebuildAllIndexes(); // Simple rebuild
    this.save();
    return `Updated ${count} rows`;
  }

  // DELETE FROM users WHERE id = 1
  delete(sql) {
    const match = sql.match(/DELETE FROM\s+(\w+)\s+WHERE\s+(\w+)\s*=\s*(.+)/i);
    if (!match) throw new Error("Invalid DELETE");

    const [_, tableName, col, valRaw] = match;
    const table = this.tables.get(tableName);
    if (!table) throw new Error("Table not found");

    let val = valRaw.trim().replace(/^['"]|['"]$/g, "");
    if (!isNaN(val)) val = Number(val);

    const oldLen = table.data.length;
    table.data = table.data.filter((row) => row[col] !== val);
    const deleted = oldLen - table.data.length;

    this.rebuildAllIndexes();
    this.save();
    return `Deleted ${deleted} rows`;
  }

  execute(sql) {
    const upper = sql.trim().toUpperCase();
    if (upper.startsWith("CREATE TABLE")) return this.createTable(sql);
    if (upper.startsWith("CREATE INDEX")) {
      const match = sql.match(/CREATE INDEX ON (\w+)\s*\((\w+)\)/i);
      return this.createIndex(match[1], match[2]);
    }
    if (upper.startsWith("INSERT INTO")) return this.insert(sql);
    if (upper.startsWith("SELECT")) return this.select(sql);
    if (upper.startsWith("UPDATE")) return this.update(sql);
    if (upper.startsWith("DELETE")) return this.delete(sql);
    throw new Error("Unsupported command");
  }
}

// REPL Mode
function startREPL() {
  const db = new SimpleDB();
  console.log('SimpleDB REPL - type SQL or "exit"');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.on("line", (input) => {
    const sql = input.trim();
    if (sql.toLowerCase() === "exit") {
      rl.close();
      return;
    }
    try {
      const result = db.execute(sql);
      if (Array.isArray(result)) {
        console.log(result);
      } else {
        console.log(result);
      }
    } catch (e) {
      console.error("Error:", e.message);
    }
  });
}

// Web App Demonstration (requires: npm install express)
function startWebDemo() {
  const express = require("express");
  const app = express();
  app.use(express.json());
  const db = new SimpleDB();

  // Setup table
  app.get("/setup", (req, res) => {
    try {
      db.execute(
        "CREATE TABLE users (id NUMBER PRIMARY KEY, name STRING UNIQUE, age NUMBER)"
      );
      res.send("Table created");
    } catch (e) {
      res.status(400).send(e.message);
    }
  });

  // INSERT (POST {id:1, name:"Alice", age:30})
  app.post("/users", (req, res) => {
    const { id, name, age } = req.body;
    try {
      db.execute(`INSERT INTO users VALUES (${id}, '${name}', ${age})`);
      res.send("Inserted");
    } catch (e) {
      res.status(400).send(e.message);
    }
  });

  // SELECT ?age=30
  app.get("/users", (req, res) => {
    const age = req.query.age;
    const sql = age
      ? `SELECT * FROM users WHERE age = ${age}`
      : "SELECT * FROM users";
    try {
      res.json(db.execute(sql));
    } catch (e) {
      res.status(400).send(e.message);
    }
  });

  app.listen(5001, () =>
    console.log("Web demo running on http://localhost:5001")
  );
}

// Run REPL by default
if (require.main === module) {
  startREPL();
  // Uncomment to run web demo instead:
  startWebDemo();
}

module.exports = SimpleDB;
