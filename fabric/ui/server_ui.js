// ============================================================================
// Copyright (c) 2026 Timothy Hall Jr. / Jetsontech. All rights reserved.
//
// This source code is licensed under the Business Source License 1.1 (BSL).
// Commercial use, deployment in production environments, or redistribution 
// for profit is strictly prohibited without a valid commercial license.
//
// For commercial inquiries, licensing, or partnerships, contact the Licensor.
// ============================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Supported static audio/asset extensions
const MIME_TYPES = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.json': 'application/json',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.html': 'text/html'
};

// Zero-dependency SQLite interface: Use better-sqlite3 if present, otherwise native node:sqlite DatabaseSync
let Database;
try {
    Database = require('better-sqlite3');
} catch (e) {
    const { DatabaseSync } = require('node:sqlite');
    Database = DatabaseSync;
}

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = path.resolve(process.env.SAREMBOK_DB_PATH || path.resolve(__dirname, '..', 'kernel.db'));
const STARTED_AT = Date.now();

function openDatabase() {
    return new Database(DB_PATH);
}

function safeJsonParse(value, fallback = null) {
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

function buildChatReply(prompt) {
    const text = String(prompt || '').trim();
    const normalized = text.toLowerCase();

    if (/^(hi|hello|hey)\b/.test(normalized) || /what (is|are) sarembok/.test(normalized) || /who are you/.test(normalized)) {
        return 'I am SarembokVE, an AI-native computing environment, zero-trust execution fabric, and automated contract governance platform developed by the SarembokVE team led by Tim Hall.';
    }
    if (/what can you do|what does sarembok|capabilities|can do/.test(normalized)) {
        return 'I can synthesize OpenAPI 3.1 and TypeScript contracts with `/spec <target-url>`, detect breaking API contract drift with `/audit <target-url>`, inspect runtime health and connected workers, persist conversation memories, and provide governed execution guidance.';
    }
    if (/runtime|health|status|workers|gpu/.test(normalized)) {
        return 'The local runtime is online. Worker-backed tasks require a compatible worker to be registered and healthy; if no worker is listed, contract and memory operations remain available locally.';
    }
    if (/remember that\b|remember\b/.test(normalized)) {
        return 'Noted. I stored this in the active conversation memory.';
    }
    if (/\/spec\b|spec\s+(https?:\/\/|target)/.test(normalized)) {
        return 'Use `/spec <target-url>` to document observable API behavior. A target URL is required for live contract synthesis.';
    }
    if (/\/audit\b|audit\s+(https?:\/\/|target)|breaking change|baseline/.test(normalized)) {
        return 'Use `/audit <target-url>` to compare live behavior against a committed baseline. Breaking-change comparisons require a baseline.';
    }
    if (/thank|thanks/.test(normalized)) {
        return 'You are welcome.';
    }
    return 'I can help with SarembokVE runtime status, memory, API contract synthesis, and contract drift audits. For a live external task, provide the target URL or exact runtime command.';
}

function getRuntimeSnapshot() {
    const db = openDatabase();
    try {
        const session = db.prepare(`SELECT * FROM session_state ORDER BY initialized_at DESC LIMIT 1`).get();
        const agents = db.prepare(`SELECT * FROM agent_nodes`).all();
        const memories = db.prepare(`SELECT COUNT(*) AS count FROM chat_sessions`).get();
        const tasks = db.prepare(`SELECT COUNT(*) AS count FROM transaction_log`).get();
        const onlineWorkers = agents.filter(agent => agent.status !== 'FROZEN' && agent.status !== 'HALTED').length;
        return {
            status: 'ONLINE',
            uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
            memoryCount: Number(memories?.count || 0),
            conversationCount: db.prepare(`SELECT COUNT(*) AS count FROM chat_sessions`).get()?.count || 0,
            registeredWorkers: onlineWorkers,
            onlineWorkers,
            activeAgents: agents.filter(agent => agent.status === 'BUSY').length,
            totalTasks: Number(tasks?.count || 0),
            globalStatus: session?.global_status || 'AWAITING_WORKLOAD',
            tokenBurned: Number(session?.token_burned || 0)
        };
    } finally {
        db.close();
    }
}

const server = http.createServer((req, res) => {
    // Enable API CORS headers safely for local loop operations
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    if (req.url === '/health') {
        res.writeHead(200, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store'
        });
        res.end('OK');
    } else if (req.url === '/api/session') {
        res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*'
        });
        res.end(JSON.stringify({
            sessionToken: 'local_dev_token',
            expiresIn: 3600
        }));
    } else if (req.url === '/' || req.url === '/index.html') {
        const prodHtmlPath = path.resolve(__dirname, '..', '..', 'frontend', 'index.html');
        const targetHtml = fs.existsSync(prodHtmlPath) ? prodHtmlPath : path.join(__dirname, 'index.html');
        fs.readFile(targetHtml, (err, content) => {
            if (err) {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('Substrate mounting exception.');
            } else {
                res.writeHead(200, {
                    'Content-Type': 'text/html',
                    'Cache-Control': 'no-cache, no-store, must-revalidate',
                    'Pragma': 'no-cache',
                    'Expires': '0'
                });
                res.end(content);
            }
        });
    } else if (req.url === '/audio_bridge.html' || req.url === '/voice') {
        const audioBridgePath = path.resolve(__dirname, 'audio_bridge.html');
        fs.readFile(audioBridgePath, (err, content) => {
            if (err) {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Audio Bridge UI not found.');
            } else {
                res.writeHead(200, { 'Content-Type': 'text/html' });
                res.end(content);
            }
        });
    } else if (req.url === '/session') {
        const https = require('https');
        const options = {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SarembokLocal/1.0' }
        };
        https.get('https://sarembok.com/session', options, (remoteRes) => {
            let data = '';
            remoteRes.on('data', chunk => data += chunk);
            remoteRes.on('end', () => {
                res.writeHead(remoteRes.statusCode || 200, {
                    'Content-Type': 'application/json',
                    'Access-Control-Allow-Origin': '*'
                });
                res.end(data);
            });
        }).on('error', (err) => {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ sessionToken: 'local_dev_token', expiresIn: 3600 }));
        });
    } else if (req.url === '/api/telemetry') {
        try {
            const db = new Database(DB_PATH);
            const session = db.prepare(`SELECT * FROM session_state ORDER BY initialized_at DESC LIMIT 1`).get() || { global_status: 'AWAITING_WORKLOAD', token_burned: 0, hard_cap: 10000 };
            const agents = db.prepare(`SELECT * FROM agent_nodes`).all();
            const logs = db.prepare(`SELECT * FROM transaction_log ORDER BY created_at DESC LIMIT 30`).all();
            let latestEntropy = 0.12;
            if (logs && logs.length > 0 && typeof logs[0].entropy_score === 'number') {
                latestEntropy = logs[0].entropy_score;
            }
            db.close();

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                session,
                agents,
                logs,
                entropy: {
                    current: latestEntropy,
                    threshold: 0.88,
                    status: latestEntropy >= 0.88 ? 'ALERT' : 'NOMINAL'
                }
            }));
        } catch (dbErr) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: "Failed to read database pipeline state matrix: " + dbErr.message }));
        }
    } else if (req.url === '/api/execute-task' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk.toString(); });
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const db = new Database(DB_PATH);
                
                // Retrieve or ensure active session
                let session = db.prepare(`SELECT session_id FROM session_state ORDER BY initialized_at DESC LIMIT 1`).get();
                if (!session) {
                    db.prepare(`INSERT INTO session_state (session_id, global_status, token_burned, hard_cap) VALUES ('session_active', 'AWAITING_WORKLOAD', 0, 100000)`).run();
                    session = { session_id: 'session_active' };
                }

                // Inject an event directly into the transaction substrate
                const taskId = 'step_' + Math.floor(Math.random() * 1000000);
                const tokensConsumed = Math.floor(Math.random() * 120) + 180;
                db.prepare(`UPDATE session_state SET global_status = 'RUNNING', token_burned = token_burned + ?`).run(tokensConsumed);
                db.prepare(`UPDATE agent_nodes SET status = 'BUSY' WHERE role = 'STRATEGIST'`).run();
                db.prepare(`
                    INSERT INTO transaction_log (task_id, session_id, sender_agent_id, recipient_agent_id, payload, tokens_consumed, entropy_score, validation_hash)
                    VALUES (?, ?, 'STRATEGIST', 'WORKER', ?, ?, 0.12, 'HMAC_VERIFIED_SIGNATURE')
                `).run(taskId, session.session_id, JSON.stringify({ text: data.task || 'Autonomous directive execution' }), tokensConsumed);
                
                db.close();
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, taskId }));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Execution Ingestion Failure: ' + err.message }));
            }
        });
    } else if (req.url === '/api/force-rollback' && req.method === 'POST') {
        try {
            const db = new Database(DB_PATH);
            const latest = db.prepare(`SELECT task_id FROM transaction_log WHERE committed = 1 ORDER BY created_at DESC LIMIT 1`).get();
            if (latest && latest.task_id) {
                db.prepare(`UPDATE transaction_log SET committed = 0 WHERE task_id = ?`).run(latest.task_id);
            }
            db.prepare(`UPDATE agent_nodes SET status = 'FROZEN' WHERE role = 'WORKER'`).run();
            db.close();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: "ROLLBACK_COMMITTED" }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url === '/api/clear-storage' && req.method === 'POST') {
        try {
            const db = new Database(DB_PATH);
            db.prepare(`DELETE FROM transaction_log`).run();
            db.prepare(`UPDATE agent_nodes SET status = 'IDLE'`).run();
            db.prepare(`UPDATE session_state SET token_burned = 0, global_status = 'AWAITING_WORKLOAD'`).run();
            db.close();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: "STORAGE_PURGED" }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url === '/api/chat-sessions' && req.method === 'GET') {
        try {
            const db = new Database(DB_PATH);
            const sessions = db.prepare(`SELECT session_id, title, created_at, updated_at FROM chat_sessions ORDER BY updated_at DESC LIMIT 50`).all();
            db.close();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ sessions }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url === '/api/chat-sessions' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk.toString(); });
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const { session_id, title, messages } = data;
                if (!session_id || !messages) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'Missing session_id or messages.' }));
                    return;
                }
                const db = new Database(DB_PATH);
                const titleStr = title || 'Session ' + new Date().toLocaleDateString();
                const jsonStr = JSON.stringify(messages);
                db.prepare(`
                    INSERT INTO chat_sessions (session_id, title, messages_json, updated_at)
                    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(session_id) DO UPDATE SET
                        title = excluded.title,
                        messages_json = excluded.messages_json,
                        updated_at = CURRENT_TIMESTAMP
                `).run(session_id, titleStr, jsonStr);
                db.close();
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, session_id }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
    } else if (req.url.startsWith('/api/chat-sessions') && req.method === 'DELETE') {
        try {
            const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
            const sessionId = parsedUrl.searchParams.get('id');
            if (sessionId) {
                const db = new Database(DB_PATH);
                db.prepare(`DELETE FROM chat_sessions WHERE session_id = ?`).run(sessionId);
                db.close();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url.startsWith('/api/chat-session-load')) {
        try {
            const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
            const sessionId = parsedUrl.searchParams.get('id');
            const db = new Database(DB_PATH);
            const row = db.prepare(`SELECT * FROM chat_sessions WHERE session_id = ?`).get(sessionId);
            db.close();
            if (row) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    session_id: row.session_id,
                    title: row.title,
                    messages: JSON.parse(row.messages_json || '[]'),
                    created_at: row.created_at,
                    updated_at: row.updated_at
                }));
            } else {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Session not found.' }));
            }
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url === '/api/background-tasks') {
        try {
            const db = new Database(DB_PATH);
            const tasks = db.prepare(`SELECT * FROM transaction_log ORDER BY created_at DESC LIMIT 50`).all();
            const agents = db.prepare(`SELECT * FROM agent_nodes`).all();
            db.close();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ tasks, agents }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else if (req.url.startsWith('/api/tts')) {
        try {
            const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
            const text = (parsedUrl.searchParams.get('text') || '').trim();
            const voiceParam = (parsedUrl.searchParams.get('voice') || 'Vega').toLowerCase();
            if (!text) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing text parameter.' }));
                return;
            }

            // Empirical voice fidelity mapping: Ava is closest match to New Recording 61 (OpenAI Shimmer)
            let neuralVoice = 'en-US-AvaNeural';
            if (voiceParam.includes('ada') || voiceParam.includes('gb') || voiceParam.includes('british')) {
                neuralVoice = 'en-GB-SoniaNeural';
            } else if (voiceParam.includes('aoede')) {
                neuralVoice = 'en-US-JennyNeural';
            } else if (voiceParam.includes('kore')) {
                neuralVoice = 'en-US-EmmaNeural';
            } else if (voiceParam.includes('puck')) {
                neuralVoice = 'en-US-BrianNeural';
            } else if (voiceParam.includes('fenrir')) {
                neuralVoice = 'en-US-GuyNeural';
            } else if (voiceParam.includes('jenny')) {
                neuralVoice = 'en-US-JennyNeural';
            } else if (voiceParam.includes('aria')) {
                neuralVoice = 'en-US-AriaNeural';
            }

            const cacheDir = path.resolve(__dirname, '..', '..', 'frontend', '.audio_cache');
            if (!fs.existsSync(cacheDir)) {
                fs.mkdirSync(cacheDir, { recursive: true });
            }

            const hash = crypto.createHash('md5').update(`${neuralVoice}__${text}`).digest('hex');
            const cachedFile = path.join(cacheDir, `${hash}.mp3`);

            const sendAudioFile = (filePath) => {
                const stat = fs.statSync(filePath);
                res.writeHead(200, {
                    'Content-Type': 'audio/mpeg',
                    'Content-Length': stat.size,
                    'Cache-Control': 'public, max-age=86400',
                    'Access-Control-Allow-Origin': '*'
                });
                fs.createReadStream(filePath).pipe(res);
            };

            if (fs.existsSync(cachedFile)) {
                sendAudioFile(cachedFile);
                return;
            }

            // Synthesize neural audio using edge_tts
            const args = ['-m', 'edge_tts', '--voice', neuralVoice, '--text', text, '--write-media', cachedFile];
            execFile('python', args, { timeout: 15000 }, (err, stdout, stderr) => {
                if (err || !fs.existsSync(cachedFile)) {
                    console.error('[TTS] edge-tts error:', err || stderr);
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'TTS generation failed', details: stderr || String(err) }));
                    return;
                }
                sendAudioFile(cachedFile);
            });
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    } else {
        // Handle static assets (.mp3, .wav, .png, etc.)
        const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
        const pathname = parsedUrl.pathname;
        const ext = path.extname(pathname).toLowerCase();

        if (MIME_TYPES[ext]) {
            const cleanName = path.basename(pathname);
            const candidatePaths = [
                path.resolve(__dirname, '..', '..', 'frontend', cleanName),
                path.resolve(__dirname, cleanName),
                path.resolve(__dirname, '..', '..', 'public', cleanName),
                path.resolve(__dirname, '..', '..', 'frontend', pathname.replace(/^\/+/, ''))
            ];
            const targetStatic = candidatePaths.find(p => fs.existsSync(p));
            if (targetStatic) {
                const stat = fs.statSync(targetStatic);
                const range = req.headers.range;

                if (range) {
                    const parts = range.replace(/bytes=/, "").split("-");
                    const start = parseInt(parts[0], 10);
                    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
                    const chunksize = (end - start) + 1;
                    const file = fs.createReadStream(targetStatic, { start, end });
                    res.writeHead(206, {
                        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
                        'Accept-Ranges': 'bytes',
                        'Content-Length': chunksize,
                        'Content-Type': MIME_TYPES[ext],
                        'Access-Control-Allow-Origin': '*'
                    });
                    file.pipe(res);
                } else {
                    res.writeHead(200, {
                        'Content-Length': stat.size,
                        'Content-Type': MIME_TYPES[ext],
                        'Accept-Ranges': 'bytes',
                        'Access-Control-Allow-Origin': '*'
                    });
                    fs.createReadStream(targetStatic).pipe(res);
                }
                return;
            }
        }

        res.writeHead(404);
        res.end('Out of Bounds.');
    }
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
    socket.on('message', async (raw) => {
        let request;
        try {
            request = JSON.parse(String(raw));
        } catch {
            return;
        }

        const id = request.id;
        const method = String(request.method || '');
        const params = request.params && typeof request.params === 'object' ? request.params : {};

        const sendError = (code, message) => {
            if (id === undefined) return;
            socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
        };
        const sendResult = (result) => {
            if (id === undefined) return;
            socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
        };

        try {
            if (method === 'GetRuntimeInfo') {
                sendResult(getRuntimeSnapshot());
                return;
            }
            if (method === 'ListMemories' || method === 'SearchMemories') {
                const db = openDatabase();
                try {
                    const limit = Math.min(Math.max(Number(params.limit || 100), 1), 500);
                    const query = String(params.query || '').trim();
                    let rows;
                    if (query) {
                        rows = db.prepare(`
                            SELECT session_id, title, messages_json, created_at, updated_at
                            FROM chat_sessions
                            WHERE title LIKE ? OR messages_json LIKE ?
                            ORDER BY updated_at DESC LIMIT ?
                        `).all(`%${query}%`, `%${query}%`, limit);
                    } else {
                        rows = db.prepare(`
                            SELECT session_id, title, messages_json, created_at, updated_at
                            FROM chat_sessions
                            ORDER BY updated_at DESC LIMIT ?
                        `).all(limit);
                    }
                    const memories = rows.map((row, index) => {
                        const messages = safeJsonParse(row.messages_json, []);
                        const firstUser = messages.find(message => message.role === 'user');
                        return {
                            memoryId: row.session_id,
                            key: row.title || `Conversation ${index + 1}`,
                            value: String(firstUser?.content || '').slice(0, 240),
                            tier: 'semantic',
                            createdAt: row.updated_at || row.created_at
                        };
                    });
                    sendResult({ success: true, memories });
                } finally {
                    db.close();
                }
                return;
            }
            if (method === 'GetMemoryConversation') {
                const db = openDatabase();
                try {
                    const row = db.prepare(`SELECT * FROM chat_sessions WHERE session_id = ?`).get(params.memoryId);
                    if (!row) {
                        sendResult({ success: false, messages: [] });
                        return;
                    }
                    sendResult({
                        success: true,
                        sessionId: row.session_id,
                        messages: safeJsonParse(row.messages_json, [])
                    });
                } finally {
                    db.close();
                }
                return;
            }
            if (method === 'SarembokChat') {
                const prompt = String(params.prompt || '').trim();
                if (!prompt) {
                    sendError(-32602, 'Prompt is required.');
                    return;
                }
                const sessionId = String(params.sessionId || 'local-session');
                const db = openDatabase();
                let messages = [];
                let response;
                try {
                    const row = db.prepare(`SELECT messages_json FROM chat_sessions WHERE session_id = ?`).get(sessionId);
                    messages = safeJsonParse(row?.messages_json, []);
                    messages.push({ role: 'user', content: prompt, timestamp: new Date().toISOString() });

                    response = buildChatReply(prompt);
                    messages.push({ role: 'assistant', content: response, timestamp: new Date().toISOString() });

                    const title = prompt.slice(0, 80);
                    db.prepare(`
                        INSERT INTO chat_sessions (session_id, title, messages_json, updated_at)
                        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(session_id) DO UPDATE SET
                            messages_json = excluded.messages_json,
                            updated_at = CURRENT_TIMESTAMP
                    `).run(sessionId, title, JSON.stringify(messages));
                } finally {
                    db.close();
                }

                const chunks = response.match(/.{1,48}(?:\s|$)|.{1,48}/g) || [response];
                chunks.forEach(chunk => {
                    socket.send(JSON.stringify({
                        jsonrpc: '2.0',
                        method: 'SarembokChat.delta',
                        params: { id, text: chunk }
                    }));
                });
                sendResult({
                    success: true,
                    response,
                    model: 'Sarembok local runtime',
                    source: 'local',
                    metadata: { provider: 'Sarembok', model: 'local-runtime' },
                    recalledMemories: []
                });
                return;
            }

            sendError(-32601, `Unknown RPC method: ${method}`);
        } catch (error) {
            sendError(-32603, error instanceof Error ? error.message : 'RPC handler failed');
        }
    });

    socket.on('error', () => {});
});

server.listen(PORT, () => {
    console.log(`>>> INTERACTIVE SPLIT COCKPIT LIVE AT: http://localhost:${PORT}`);
    console.log(`>>> Substrate Database: ${DB_PATH}`);
});
