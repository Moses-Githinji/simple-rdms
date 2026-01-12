import { Database } from './src/core/Database.js';

// Create a new database instance
const db = new Database('test-db');

// Function to safely drop a table if it exists
async function dropTableIfExists(tableName) {
  try {
    console.log(`=== Dropping table '${tableName}' if it exists ===`);
    const result = await db.execute(`DROP TABLE IF EXISTS ${tableName}`);
    console.log(result.message || `Table '${tableName}' dropped successfully`);
  } catch (error) {
    console.error('Error dropping table:', error.message);
    throw error;
  }
}

// Function to execute and log SQL queries
async function execAndLog(sql) {
  console.log('\nExecuting SQL:', sql);
  try {
    const result = await db.execute(sql);
    console.log('Result:', result);
    return result;
  } catch (error) {
    console.error('Error executing SQL:', error.message);
    throw error;
  }
}

// Test function to demonstrate SQL operations
async function testSQLOperations() {
  try {
    // Clean up any existing tables
    await dropTableIfExists('users');

    console.log('\n=== Creating a new table ===');
    await execAndLog(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        age INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Table "users" created successfully!');

    console.log('\n=== Inserting data ===');
    await execAndLog("INSERT INTO users (id, name, email, age) VALUES (1, 'John Doe', 'john@example.com', 30)");
    await execAndLog("INSERT INTO users (id, name, email, age) VALUES (2, 'Jane Smith', 'jane@example.com', 25)");
    await execAndLog("INSERT INTO users (id, name, email, age) VALUES (3, 'Bob Johnson', 'bob@example.com', 35)");
    console.log('Inserted 3 users');

    console.log('\n=== Querying all users ===');
    const allUsers = await db.execute('SELECT * FROM users');
    console.table(allUsers);

    console.log('\n=== Querying users with WHERE clause ===');
    const youngUsers = await db.execute("SELECT id, name, age FROM users WHERE age < 30");
    console.table(youngUsers);

    console.log('\n=== Updating a user ===');
    await db.execute("UPDATE users SET age = 31 WHERE name = 'John Doe'");
    console.log('Updated John\'s age to 31');

    console.log('\n=== Verifying the update ===');
    const john = await db.execute("SELECT * FROM users WHERE name = 'John Doe'");
    console.table(john);

    console.log('\n=== Deleting a user ===');
    await db.execute("DELETE FROM users WHERE name = 'Bob Johnson'");
    console.log('Deleted Bob Johnson');

    console.log('\n=== Final user list ===');
    const finalUsers = await db.execute('SELECT * FROM users ORDER BY name');
    console.table(finalUsers);

    console.log('\n=== Test completed successfully! ===');
  } catch (error) {
    console.error('Error during test:', error);
  }
}

// Run the test
testSQLOperations();
