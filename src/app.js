import express from "express";
import { Database } from "./core/Database.js";
import path from "path";
import { fileURLToPath } from "url";
import cors from "cors";

// ES Modules fix for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 5001;

// Middleware
app.use(cors());
app.use(express.json());

// Initialize database
const db = new Database("default", { storagePath: "./data" });

// Serve static files from the public directory
const publicPath = path.join(__dirname, "../public");
app.use(express.static(publicPath));

// API Routes
app.get("/api/tables", (req, res) => {
  try {
    const tables = Array.from(db.tables.keys());
    res.json({ success: true, data: tables });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// API route to execute SQL
app.post("/api/execute", express.json(), async (req, res) => {
  try {
    const { sql } = req.body;
    if (!sql) {
      throw new Error("No SQL query provided");
    }

    console.log("Executing SQL:", sql);
    const result = await db.execute(sql);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error("Error executing SQL:", error);
    res.status(400).json({ success: false, error: error.message });
  }
});

app.get("/api/table/:name", (req, res) => {
  try {
    const tableName = req.params.name;
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;

    const table = db.getTable(tableName);
    const data = table.getData().slice(offset, offset + limit);

    res.json({
      success: true,
      data,
      total: table.getData().length,
      limit,
      offset,
    });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

// Handle client-side routing - must be after all other routes
app.use((req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/api/")) {
    res.sendFile(path.join(publicPath, "index.html"));
  } else {
    next();
  }
});

// Start the server
const server = app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

// Handle unhandled promise rejections
process.on("unhandledRejection", (err) => {
  console.error("Unhandled Rejection:", err);
  if (server) {
    server.close(() => {
      process.exit(1);
    });
  } else {
    process.exit(1);
  }
});

// Handle uncaught exceptions
process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
  if (server) {
    server.close(() => {
      process.exit(1);
    });
  } else {
    process.exit(1);
  }
});

export { app };

// If this file is run directly, start the server
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Nothing to do here as the server is already started above
}
