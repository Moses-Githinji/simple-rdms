# SimpleDB - A Simple Relational Database Management System

SimpleDB is a lightweight, in-memory relational database management system with a SQL-like interface. It's built with Node.js and provides a simple way to store and query structured data.

## Features

- SQL-like syntax for database operations
- Transaction support (BEGIN, COMMIT, ROLLBACK)
- JOIN operations (INNER, LEFT)
- In-memory storage with optional persistence to disk
- Support for multiple data types (String, Number, Boolean, Date, JSON)
- Indexing support for faster queries
- Simple web interface for database management
- Command-line interface (CLI) for direct database access
- RESTful API for programmatic access

## Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/yourusername/simpledb.git
   cd simpledb
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

## Usage

### Command Line Interface (CLI)

Start the CLI:
```bash
npm run cli
```

Example commands:
```sql
-- Create a table
CREATE TABLE users (id INTEGER PRIMARY KEY, name STRING, email STRING UNIQUE);

-- Insert data
INSERT INTO users (name, email) VALUES ('John Doe', 'john@example.com');

-- Query data
SELECT * FROM users;

-- Update data
UPDATE users SET name = 'Jane Doe' WHERE id = 1;

-- Use transactions
BEGIN;
  INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com');
  INSERT INTO profiles (user_id, bio) VALUES (LAST_INSERT_ID(), 'Software Developer');
COMMIT;

-- Or rollback on error
BEGIN;
  UPDATE accounts SET balance = balance - 100 WHERE id = 1;
  UPDATE accounts SET balance = balance + 100 WHERE id = 2;
  -- If anything goes wrong, the transaction will be rolled back
COMMIT;

-- Use JOIN operations
SELECT u.name, o.order_id, o.amount 
FROM users u
JOIN orders o ON u.id = o.user_id
WHERE u.status = 'active';

-- LEFT JOIN to include users without orders
SELECT u.name, o.order_id, o.amount 
FROM users u
LEFT JOIN orders o ON u.id = o.user_id;

-- Delete data
DELETE FROM users WHERE id = 1;
```

### Web Interface

Start the web server:
```bash
npm start
```

Then open your browser to: http://localhost:5001

### API Endpoints

- `GET /api/tables` - List all tables
- `GET /api/table/:name` - Get table data
- `POST /api/query` - Execute a SQL query

## Data Types

- `STRING` - Text data
- `INTEGER` - Whole numbers
- `FLOAT` - Decimal numbers
- `BOOLEAN` - True/False values
- `DATE` - Date and time
- `JSON` - JSON data

## Examples

### Creating a table
```sql
CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  name STRING NOT NULL,
  price FLOAT,
  in_stock BOOLEAN DEFAULT true,
  created_at DATE DEFAULT CURRENT_TIMESTAMP
);
```

### Inserting data
```sql
INSERT INTO products (name, price) VALUES ('Laptop', 999.99);
INSERT INTO products (name, price, in_stock) VALUES ('Mouse', 24.99, false);
```

### Querying data
```sql
-- Get all products
SELECT * FROM products;

-- Filter and sort
SELECT name, price FROM products 
WHERE price > 50 AND in_stock = true 
ORDER BY price DESC;
```

## License

MIT
