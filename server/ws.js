// Minimal WebSocket server (RFC 6455) on Node's standard library, so the
// arcade stays dependency-free. Text messages only; enough for JSON game
// messages. Browsers' built-in WebSocket and Node's global WebSocket both
// talk to it.
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 64 * 1024;   // bigger messages close the connection (1009)
const PING_EVERY = 25000;        // keeps phones' connections alive and spots dead ones

// One WebSocket connection. Events: 'message' (string), 'close' (code).
class Connection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.open = true;
    this.buffer = Buffer.alloc(0);
    this.parts = [];      // fragments of a message split across frames
    this.partsSize = 0;
    this.partsOpcode = 0;
    this.alive = true;
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.finish(1006));
    socket.on('error', () => this.finish(1006));
    this.pinger = setInterval(() => {
      if (!this.alive) { this.terminate(); return; }
      this.alive = false;
      this.frame(0x9, Buffer.alloc(0));
    }, PING_EVERY);
    this.pinger.unref();
  }

  onData(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.open) {
      const b = this.buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const hi = b.readUInt32BE(2);
        if (hi !== 0) { this.close(1009); return; }
        len = b.readUInt32BE(6);
        off = 10;
      }
      if (!masked) { this.close(1002); return; } // clients must mask
      if (len > MAX_MESSAGE) { this.close(1009); return; }
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = b[off + 4 + i] ^ mask[i & 3];
      this.buffer = b.subarray(off + 4 + len);
      this.onFrame(fin, opcode, payload);
    }
  }

  onFrame(fin, opcode, payload) {
    this.alive = true;
    if (opcode === 0x8) { // close
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      this.close(code === 1005 ? 1000 : code);
      return;
    }
    if (opcode === 0x9) { this.frame(0xa, payload); return; } // ping -> pong
    if (opcode === 0xa) return;                                 // pong
    if (opcode === 0x1 || opcode === 0x2) {
      if (this.parts.length) { this.close(1002); return; }
      this.partsOpcode = opcode;
    } else if (opcode !== 0x0 || !this.parts.length) {
      this.close(1002);
      return;
    }
    this.parts.push(payload);
    this.partsSize += payload.length;
    if (this.partsSize > MAX_MESSAGE) { this.close(1009); return; }
    if (!fin) return;
    const data = Buffer.concat(this.parts);
    const op = this.partsOpcode;
    this.parts = [];
    this.partsSize = 0;
    if (op === 0x1) this.emit('message', data.toString('utf8'));
  }

  frame(opcode, payload) {
    if (!this.open || this.socket.destroyed) return;
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | opcode;
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | opcode;
      head[1] = 127;
      head.writeUInt32BE(0, 2);
      head.writeUInt32BE(len, 6);
    }
    this.socket.write(Buffer.concat([head, payload]));
  }

  send(text) {
    this.frame(0x1, Buffer.from(text, 'utf8'));
  }

  close(code = 1000) {
    if (!this.open) return;
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    this.frame(0x8, body);
    this.socket.end();
    this.finish(code);
  }

  terminate() {
    this.socket.destroy();
    this.finish(1006);
  }

  finish(code) {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.pinger);
    this.emit('close', code);
  }
}

// Completes the handshake for an HTTP 'upgrade' request. Returns the
// Connection, or null after refusing a bad request.
function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const upgrade = (req.headers.upgrade || '').toLowerCase();
  if (req.method !== 'GET' || upgrade !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const acceptKey = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`,
  );
  return new Connection(socket);
}

module.exports = { accept, Connection, MAX_MESSAGE };
