import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from './db.ts';
import { extractSessionUser } from './security.ts';
import type express from 'express';

interface AuthedSocket extends WebSocket {
  userId?: string;
  fullName?: string;
  isAlive?: boolean;
  subscriptions?: Set<string>;
}

const userSockets = new Map<string, Set<AuthedSocket>>();
let wssInstance: WebSocketServer | null = null;

function isConnectParticipant(conversationId: string, userId: string): boolean {
  const row = db
    .prepare('SELECT finder_id, owner_id FROM connect_conversations WHERE id = ?')
    .get(conversationId) as { finder_id?: string; owner_id?: string } | undefined;
  if (!row) return false;
  return String(row.finder_id) === userId || String(row.owner_id) === userId;
}

function getConversationParticipantIds(conversationId: string): string[] {
  const row = db
    .prepare('SELECT finder_id, owner_id FROM connect_conversations WHERE id = ?')
    .get(conversationId) as { finder_id?: string; owner_id?: string } | undefined;
  if (!row) return [];
  return [String(row.finder_id), String(row.owner_id)];
}

export function attachConnectWebSocketServer(httpServer: http.Server): WebSocketServer {
  if (wssInstance) return wssInstance;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  wssInstance = wss;

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws/connect') {
        return;
      }

      const user = extractSessionUser(req as unknown as express.Request);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        const client = ws as AuthedSocket;
        client.userId = user.id;
        client.fullName = user.fullName;
        client.isAlive = true;
        client.subscriptions = new Set();
        wss.emit('connection', client, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: AuthedSocket) => {
    const uid = ws.userId;
    if (!uid) {
      ws.close(1008, 'Unauthorized');
      return;
    }

    let bucket = userSockets.get(uid);
    if (!bucket) {
      bucket = new Set();
      userSockets.set(uid, bucket);
    }
    bucket.add(ws);

    ws.send(JSON.stringify({ type: 'ws:ready', userId: uid }));

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString('utf8')) as {
          type?: string;
          conversationId?: string;
          isTyping?: boolean;
          messageId?: string;
          kind?: 'delivered' | 'read';
        };

        if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }

        const convId = typeof data.conversationId === 'string' ? data.conversationId : '';
        if (!convId || !isConnectParticipant(convId, uid)) {
          return;
        }

        if (data.type === 'subscribe') {
          ws.subscriptions?.add(convId);
          return;
        }

        if (data.type === 'typing') {
          const participants = getConversationParticipantIds(convId).filter((id) => id !== uid);
          emitConnectEvent(participants, {
            type: 'typing:update',
            conversationId: convId,
            userId: uid,
            fullName: ws.fullName ?? 'Participant',
            isTyping: Boolean(data.isTyping),
          });
          return;
        }

        if (data.type === 'receipt:ack' && typeof data.messageId === 'string') {
          const msg = db
            .prepare('SELECT id, sender_id, conversation_id FROM connect_messages WHERE id = ? AND conversation_id = ?')
            .get(data.messageId, convId) as { id?: string; sender_id?: string } | undefined;
          if (!msg || String(msg.sender_id) === uid) return;

          const now = new Date().toISOString();
          const kind = data.kind === 'read' ? 'read' : 'delivered';
          db.prepare(
            `INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(message_id, user_id) DO UPDATE SET
               delivered_at = COALESCE(connect_receipts.delivered_at, excluded.delivered_at),
               read_at = CASE WHEN excluded.read_at IS NOT NULL THEN excluded.read_at ELSE connect_receipts.read_at END`
          ).run(data.messageId, uid, now, kind === 'read' ? now : null);

          emitConnectEvent(getConversationParticipantIds(convId), {
            type: 'receipt:update',
            conversationId: convId,
            messageId: data.messageId,
            userId: uid,
            deliveredAt: now,
            readAt: kind === 'read' ? now : null,
          });
        }
      } catch {
        // Ignore malformed client frames safely
      }
    });

    ws.on('close', () => {
      const set = userSockets.get(uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(uid);
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as AuthedSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 30_000);
  heartbeat.unref();

  return wss;
}

export function emitConnectEvent(userIds: string[], payload: Record<string, unknown>): void {
  const serialized = JSON.stringify(payload);
  const uniqueIds = new Set(userIds);
  for (const uid of uniqueIds) {
    const sockets = userSockets.get(uid);
    if (!sockets) continue;
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        try {
          sock.send(serialized);
        } catch {
          // ignore broken pipe
        }
      }
    }
  }
}
