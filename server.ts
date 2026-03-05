import express from 'express';
import cors from 'cors';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_development_only';

let pool: Pool | null = null;

function getDb() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL environment variable is missing. Please configure it with your Railway PostgreSQL URL.');
    }
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false } // Common for Railway/hosted DBs
    });
  }
  return pool;
}

// Initialize DB table
async function initDb() {
  try {
    const db = getDb();
    await db.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('Database initialized');
  } catch (err: any) {
    console.error('Failed to initialize database:', err.message);
  }
}

if (process.env.DATABASE_URL) {
  initDb();
}

// Auth Routes
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    
    let db;
    try {
      db = getDb();
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    
    const result = await db.query(
      'INSERT INTO users (email, password) VALUES ($1, $2) RETURNING id, email',
      [email, hashedPassword]
    );
    
    const user = result.rows[0];
    const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    
    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (err: any) {
    if (err.code === '23505') { // unique violation
      return res.status(400).json({ error: 'Email already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    
    let db;
    try {
      db = getDb();
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }

    const result = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    
    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) return res.status(401).json({ error: 'Invalid credentials' });
    
    const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Yoco Payment Processing Route
app.post('/api/pay/yoco', async (req, res) => {
  try {
    const { token, amountInCents, currency } = req.body;
    
    if (!token || !amountInCents) {
      return res.status(400).json({ error: 'Token and amount are required' });
    }

    const YOCO_SECRET_KEY = process.env.YOCO_SECRET_KEY || 'sk_test_963682c4gOol69q2b694';
    if (!YOCO_SECRET_KEY) {
      return res.status(500).json({ error: 'Yoco Secret Key is not configured on the server.' });
    }

    // Call Yoco's Charge API to finalize the payment
    const response = await fetch('https://online.yoco.com/v1/charges/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Secret-Key': YOCO_SECRET_KEY
      },
      body: JSON.stringify({
        token: token,
        amountInCents: amountInCents,
        currency: currency || 'ZAR'
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Payment failed on Yoco servers');
    }

    // Payment successful!
    res.json({ success: true, chargeId: data.id, status: data.status });
  } catch (err: any) {
    console.error('Yoco Payment Error:', err);
    res.status(500).json({ error: err.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
