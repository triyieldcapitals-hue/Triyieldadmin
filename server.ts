import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

const app = express();
const PORT = 3000;
const DB_FILE = path.join(process.cwd(), 'database.json');

app.use(express.json({ limit: '10mb' }));

// Memory cache for the database
let dbStore: Record<string, any> = {};
let globalVersion = 0;

// Load database from file
if (fs.existsSync(DB_FILE)) {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    dbStore = JSON.parse(raw);
    console.log('[Server DB] Loaded existing database with', Object.keys(dbStore).length, 'keys');
  } catch (err) {
    console.error('[Server DB] Error loading database, starting empty:', err);
    dbStore = {};
  }
} else {
  console.log('[Server DB] Creating new database');
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify({}, null, 2));
  } catch (err) {
    console.error('[Server DB] Error creating database file:', err);
  }
}

// Helper to save server database
function saveStore() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(dbStore, null, 2));
  } catch (err) {
    console.error('[Server DB] Failed to persist database:', err);
  }
}

// API Routes
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', keys: Object.keys(dbStore).length });
});

// Get a single document
app.get('/api/db/get', (req, res) => {
  const docPath = req.query.path as string;
  if (!docPath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  const normalized = docPath.replace(/^\//, '').replace(/\/$/, '');
  const data = dbStore[normalized];
  if (data !== undefined) {
    res.json({ exists: true, data });
  } else {
    res.json({ exists: false, data: null });
  }
});

// Set a document
app.post('/api/db/set', (req, res) => {
  const { path: docPath, data, merge } = req.body;
  if (!docPath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  const normalized = docPath.replace(/^\//, '').replace(/\/$/, '');
  
  if (merge) {
    const existing = dbStore[normalized] || {};
    dbStore[normalized] = { ...existing, ...data };
  } else {
    dbStore[normalized] = data;
  }
  
  globalVersion += 1;
  saveStore();
  res.json({ success: true, path: normalized, data: dbStore[normalized], version: globalVersion });
});

// Delete a document
app.post('/api/db/delete', (req, res) => {
  const { path: docPath } = req.body;
  if (!docPath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  const normalized = docPath.replace(/^\//, '').replace(/\/$/, '');
  delete dbStore[normalized];
  globalVersion += 1;
  saveStore();
  res.json({ success: true, version: globalVersion });
});

// Get a full collection (all keys that match the collection path prefix)
app.get('/api/db/collection', (req, res) => {
  const colPath = req.query.path as string;
  if (!colPath) {
    res.status(400).json({ error: 'Missing collection path' });
    return;
  }
  const normalizedCol = colPath.replace(/^\//, '').replace(/\/$/, '');
  
  const items: any[] = [];
  for (const [key, val] of Object.entries(dbStore)) {
    // A document path key belongs to the collection if it matches: colPath + '/' + docId
    const keyParts = key.split('/');
    if (keyParts.length < 2) continue;
    const parentPath = keyParts.slice(0, keyParts.length - 1).join('/');
    const docId = keyParts[keyParts.length - 1];
    
    if (parentPath === normalizedCol) {
      items.push({ id: docId, ...val });
    }
  }
  
  res.json({ items });
});

// Get all documents (entire db)
app.get('/api/db/all', (req, res) => {
  res.json({ dbStore, version: globalVersion });
});

// Simple change detection endpoint (long polling or quick check)
app.get('/api/db/version', (req, res) => {
  res.json({ version: globalVersion });
});

// Increment version helper on any state mutations
app.use((req, res, next) => {
  if (req.method === 'POST') {
    globalVersion += 1;
  }
  next();
});

// Vite Integration
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    console.log('[Server] Mounted Vite Middlewares in Dev Mode');
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    console.log('[Server] Serving Static Build from /dist in Production');
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] Resilient state server listening at http://0.0.0.0:${PORT}`);
  });
}

startServer();
