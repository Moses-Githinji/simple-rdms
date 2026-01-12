#!/usr/bin/env node

import { createInterface } from 'readline';
import { Database } from './core/Database.js';
import { fileURLToPath } from 'url';
import path from 'path';
import chalk from 'chalk';
import ora from 'ora';

// Get the directory name in ES module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class SimpleDBCLI {
  constructor() {
    this.db = null;
    this.currentDb = 'default';
    this.spinner = ora();
    this.rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: chalk.blue('> '),
      completer: this.autoComplete.bind(this)
    });

    this.commands = {
      'help': this.showHelp,
      'exit': this.exit,
      'clear': this.clearScreen,
      'use': this.useDatabase,
      'tables': this.showTables
    };

    this.setupEventListeners();
    this.initDatabase();
  }

  initDatabase() {
    const dbPath = path.join(process.cwd(), 'data');
    this.db = new Database(this.currentDb, { storagePath: dbPath });
    console.log(chalk.green(`Connected to database '${this.currentDb}'`));
    this.showHelp();
    this.rl.prompt();
  }

  setupEventListeners() {
    this.rl.on('line', async (line) => {
      const input = line.trim();
      
      if (!input) {
        this.rl.prompt();
        return;
      }

      // Check for built-in commands
      const [command, ...args] = input.split(' ').filter(Boolean);
      const cmdHandler = this.commands[command.toLowerCase()];
      
      if (cmdHandler) {
        await cmdHandler.call(this, ...args);
      } else {
        // Handle SQL commands
        try {
          this.spinner.start('Executing...');
          const result = await this.db.execute(input);
          this.spinner.succeed('Done');
          
          if (Array.isArray(result)) {
            if (result.length === 0) {
              console.log(chalk.yellow('No results found.'));
            } else {
              console.table(result);
            }
          } else if (result !== undefined) {
            console.log(result);
          }
        } catch (error) {
          this.spinner.fail('Error');
          console.error(chalk.red(`Error: ${error.message}`));
        }
      }
      
      this.rl.prompt();
    });

    this.rl.on('close', () => {
      console.log(chalk.yellow('\nGoodbye!'));
      process.exit(0);
    });
  }

  // Command handlers
  showHelp() {
    console.log(chalk.cyan('\nAvailable commands:'));
    console.log('  help                      - Show this help message');
    console.log('  exit                      - Exit the CLI');
    console.log('  clear                     - Clear the screen');
    console.log('  use <database>            - Switch to a different database');
    console.log('  tables                    - List all tables in current database');
    console.log('\nSQL Commands:');
    console.log('  CREATE TABLE ...          - Create a new table');
    console.log('  DROP TABLE ...            - Drop a table');
    console.log('  INSERT INTO ...           - Insert data into a table');
    console.log('  SELECT ...                - Query data from a table');
    console.log('  UPDATE ...                - Update data in a table');
    console.log('  DELETE FROM ...           - Delete data from a table');
    console.log('  CREATE INDEX ...          - Create an index on a column');
    console.log('  DROP INDEX ...            - Drop an index');
    console.log();
  }

  exit() {
    console.log(chalk.yellow('Exiting...'));
    process.exit(0);
  }

  clearScreen() {
    console.clear();
  }

  async useDatabase(dbName) {
    if (!dbName) {
      console.log(chalk.red('Please specify a database name'));
      return;
    }

    this.spinner.start(`Switching to database '${dbName}'...`);
    try {
      this.currentDb = dbName;
      const dbPath = path.join(process.cwd(), 'data');
      this.db = new Database(dbName, { storagePath: dbPath });
      this.spinner.succeed(`Using database '${dbName}'`);
    } catch (error) {
      this.spinner.fail(`Failed to switch to database '${dbName}': ${error.message}`);
    }
  }

  async showTables() {
    try {
      const tables = Array.from(this.db.tables.keys());
      if (tables.length === 0) {
        console.log(chalk.yellow('No tables found.'));
      } else {
        console.log(chalk.cyan('\nTables:'));
        tables.forEach(table => console.log(`  - ${table}`));
        console.log();
      }
    } catch (error) {
      console.error(chalk.red(`Error: ${error.message}`));
    }
  }

  // Auto-completion for commands and table names
  autoComplete(line) {
    const completions = [
      'CREATE TABLE', 'DROP TABLE', 'INSERT INTO', 'SELECT', 'UPDATE', 
      'DELETE FROM', 'CREATE INDEX', 'DROP INDEX', 'help', 'exit', 
      'clear', 'use', 'tables'
    ];
    
    // Add table names to completions
    if (this.db) {
      completions.push(...Array.from(this.db.tables.keys()));
    }
    
    const hits = completions.filter(c => c.startsWith(line.toUpperCase()));
    return [hits.length ? hits : completions, line];
  }
}

// Start the CLI
console.log(chalk.cyan('SimpleDB CLI - Type "help" for available commands\n'));
new SimpleDBCLI();
