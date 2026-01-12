// app.js - Simple web demo using our database
const express = require("express");
const SimpleDB = require("./simpledb"); // ← links to your main file

const app = express();
app.use(express.json());

// Enhanced CSP headers
const setCSPHeaders = (req, res, next) => {
  res.setHeader('Content-Security-Policy', 
    "default-src 'self'; " +
    "connect-src 'self' http://localhost:* ws://localhost:* wss://localhost:*; " +
    "script-src 'self' 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:;"
  );
  next();
};

// Apply CSP to all routes
app.use(setCSPHeaders);

// Add a root route
app.get('/', (req, res) => {
  res.send(`
    <h1>SimpleDB Web Interface</h1>
    <p>Available endpoints:</p>
    <ul>
      <li>GET /setup - Initialize the database</li>
      <li>POST /users - Add a new user (requires id, name, age in JSON body)</li>
      <li>GET /users - List all users (optional query: ?age=X to filter by age)</li>
    </ul>
  `);
});

const db = new SimpleDB();

app.get("/setup", (req, res) => {
  try {
    db.execute(
      "CREATE TABLE users (id NUMBER PRIMARY KEY, name STRING UNIQUE, age NUMBER)"
    );
    res.send("Database table created!");
  } catch (e) {
    res.status(400).send(e.message);
  }
});

app.post("/users", (req, res) => {
  const { id, name, age } = req.body;
  try {
    db.execute(`INSERT INTO users VALUES (${id}, '${name}', ${age})`);
    res.send("User added!");
  } catch (e) {
    res.status(400).send(e.message);
  }
});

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

app.listen(5001, () => {
  console.log("Web server running → open http://localhost:5001");
  console.log("First visit: http://localhost:5001/setup");
});
