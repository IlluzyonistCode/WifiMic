const http = require('http')
const https = require('https')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const os = require('os')

const port = Number(process.env.PORT) || 8080
const tlsPort = Number(process.env.TLS_PORT) || 8443
const accessKey = process.env.KEY || ''
const tlsCertFile = process.env.TLS_CERT || ''
const tlsKeyFile = process.env.TLS_KEY || ''
const recordingsDir = process.env.RECORDINGS_DIR || path.join(__dirname, 'recordings')
const publicDir = path.join(__dirname, 'public')

const wsGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const maxMessageBytes = 2 * 1024 * 1024
const mimeTypes = {
'.html': 'text/html; charset=utf-8',
'.js': 'text/javascript; charset=utf-8',
'.css': 'text/css; charset=utf-8',
'.svg': 'image/svg+xml',
'.png': 'image/png',
'.ico': 'image/x-icon'
}

let micConnection = null
let micRecorder = null
let micSampleRate = 0
const listeners = new Set()

class WavRecorder {
constructor(dir, sampleRate) {
fs.mkdirSync(dir, { recursive: true })
const stamp = new Date().toISOString().replace(/:/g, '-')
this.filePath = path.join(dir, 'session-' + stamp + '.wav')
this.sampleRate = sampleRate
this.dataBytes = 0
this.file = fs.createWriteStream(this.filePath)
this.file.write(this.buildHeader())
}
buildHeader() {
const header = Buffer.alloc(44)
header.write('RIFF', 0, 'ascii')
header.writeUInt32LE(0, 4)
header.write('WAVE', 8, 'ascii')
header.write('fmt ', 12, 'ascii')
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(1, 22)
header.writeUInt32LE(this.sampleRate, 24)
header.writeUInt32LE(this.sampleRate * 2, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36, 'ascii')
header.writeUInt32LE(0, 40)
return header
}
append(chunk) {
this.dataBytes += chunk.length
this.file.write(chunk)
}
finish() {
const filePath = this.filePath
const dataBytes = this.dataBytes
this.file.end(() => {
const handle = fs.openSync(filePath, 'r+')
const riffSize = Buffer.alloc(4)
riffSize.writeUInt32LE(36 + dataBytes, 0)
fs.writeSync(handle, riffSize, 0, 4, 4)
const dataSize = Buffer.alloc(4)
dataSize.writeUInt32LE(dataBytes, 0)
fs.writeSync(handle, dataSize, 0, 4, 40)
fs.closeSync(handle)
})
}
}

function handleRequest(request, response) {
const url = new URL(request.url, 'http://localhost')
const route = url.pathname
if (route === '/') {
streamFile(response, path.join(publicDir, 'controller.html'))
return
}
if (route === '/listen') {
streamFile(response, path.join(publicDir, 'listener.html'))
return
}
const relative = route.replace(/^\/+/, '')
const target = path.normalize(path.join(publicDir, relative))
const insidePublic = target === publicDir || target.startsWith(publicDir + path.sep)
if (!insidePublic) {
respondText(response, 403, 'forbidden')
return
}
fs.stat(target, (error, stats) => {
if (error || !stats.isFile()) {
respondText(response, 404, 'not found')
return
}
streamFile(response, target)
})
}

function streamFile(response, filePath) {
const type = mimeTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
response.writeHead(200, { 'Content-Type': type })
fs.createReadStream(filePath).pipe(response)
}

function respondText(response, code, text) {
response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' })
response.end(text)
}

function handleUpgrade(request, socket, head) {
socket.setNoDelay(true)
const isWebSocket = String(request.headers.upgrade || '').toLowerCase() === 'websocket'
if (!isWebSocket) {
socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
socket.destroy()
return
}
const url = new URL(request.url, 'http://localhost')
if (accessKey && url.searchParams.get('key') !== accessKey) {
socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
socket.destroy()
return
}
if (url.pathname === '/ws/mic') {
const connection = acceptSocket(request, socket, head)
attachMic(connection, normalizeSampleRate(url.searchParams.get('rate')))
return
}
if (url.pathname === '/ws/listen') {
const connection = acceptSocket(request, socket, head)
attachListener(connection)
return
}
socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
socket.destroy()
}

function acceptSocket(request, socket, head) {
const acceptHash = crypto.createHash('sha1').update(String(request.headers['sec-websocket-key']) + wsGuid).digest('base64')
socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptHash + '\r\n\r\n')
const connection = { socket, buffer: Buffer.alloc(0), assembly: null, assemblyOpcode: 0, role: '' }
if (head && head.length) receiveChunk(connection, head)
socket.on('data', chunk => receiveChunk(connection, chunk))
socket.on('close', () => dropConnection(connection))
socket.on('error', () => socket.destroy())
return connection
}

function attachMic(connection, sampleRate) {
if (micConnection) {
closeConnection(connection, 1013, 'another microphone is active')
return
}
connection.role = 'mic'
micConnection = connection
micSampleRate = sampleRate
micRecorder = new WavRecorder(recordingsDir, sampleRate)
announceSampleRate()
}

function attachListener(connection) {
connection.role = 'listener'
listeners.add(connection)
if (micConnection && micSampleRate) sendFrame(connection, 2, buildHeaderFrame(micSampleRate))
}

function dropConnection(connection) {
if (connection.role === 'listener') listeners.delete(connection)
if (connection.role === 'mic' && micConnection === connection) {
micConnection = null
micSampleRate = 0
if (micRecorder) {
micRecorder.finish()
micRecorder = null
}
}
}

function handleMicAudio(payload) {
micRecorder.append(payload)
const frame = encodeFrame(2, payload)
listeners.forEach(listener => sendRawFrame(listener, frame))
}

function announceSampleRate() {
const frame = buildHeaderFrame(micSampleRate)
listeners.forEach(listener => sendRawFrame(listener, frame))
}

function normalizeSampleRate(rawRate) {
const rate = Number(rawRate)
if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) return 48000
return rate
}

function receiveChunk(connection, chunk) {
connection.buffer = connection.buffer.length === 0 ? chunk : Buffer.concat([connection.buffer, chunk])
readFrames(connection)
}

function readFrames(connection) {
for (;;) {
const buffer = connection.buffer
if (buffer.length < 2) return
const firstByte = buffer[0]
const finalFrame = (firstByte & 128) !== 0
const opcode = firstByte & 15
const secondByte = buffer[1]
const masked = (secondByte & 128) !== 0
let payloadLength = secondByte & 127
let headerLength = 2
if (payloadLength === 126) {
if (buffer.length < 4) return
payloadLength = buffer.readUInt16BE(2)
headerLength = 4
} else if (payloadLength === 127) {
if (buffer.length < 10) return
payloadLength = Number(buffer.readBigUInt64BE(2))
headerLength = 10
}
if (payloadLength > maxMessageBytes) {
connection.socket.destroy()
return
}
const start = headerLength + (masked ? 4 : 0)
const end = start + payloadLength
if (buffer.length < end) return
const payload = buffer.subarray(start, end)
if (masked) unmaskInPlace(payload, buffer.subarray(headerLength, headerLength + 4))
connection.buffer = buffer.subarray(end)
handleFrame(connection, finalFrame, opcode, payload)
}
}

function unmaskInPlace(payload, maskKey) {
for (let i = 0; i < payload.length; i++) {
payload[i] ^= maskKey[i & 3]
}
}

function handleFrame(connection, finalFrame, opcode, payload) {
if (opcode === 9) {
sendFrame(connection, 10, payload)
return
}
if (opcode === 10) return
if (opcode === 8) {
dropConnection(connection)
connection.socket.destroy()
return
}
if (opcode === 1 || opcode === 2) {
connection.assembly = [payload]
connection.assemblyOpcode = opcode
} else if (opcode === 0 && connection.assembly) {
connection.assembly.push(payload)
} else {
return
}
if (finalFrame) {
const message = Buffer.concat(connection.assembly)
const messageOpcode = connection.assemblyOpcode
connection.assembly = null
if (messageOpcode === 1) {
closeConnection(connection, 1002, 'binary frames only')
return
}
deliverMessage(connection, message)
}
}

function deliverMessage(connection, message) {
if (connection.role !== 'mic') return
if (!micRecorder) return
handleMicAudio(message)
}

function encodeFrame(opcode, payload) {
const length = payload.length
let headerLength = 2
if (length > 65535) headerLength = 10
else if (length > 125) headerLength = 4
const header = Buffer.alloc(headerLength)
header[0] = 128 | opcode
if (headerLength === 2) header[1] = length
else if (headerLength === 4) {
header[1] = 126
header.writeUInt16BE(length, 2)
} else {
header[1] = 127
header.writeBigUInt64BE(BigInt(length), 2)
}
return Buffer.concat([header, payload])
}

function sendFrame(connection, opcode, payload) {
sendRawFrame(connection, encodeFrame(opcode, payload))
}

function sendRawFrame(connection, frame) {
try {
connection.socket.write(frame)
} catch {
connection.socket.destroy()
}
}

function closeConnection(connection, code, reason) {
connection.socket.write(encodeFrame(8, buildClosePayload(code, reason)), () => connection.socket.destroy())
setTimeout(() => connection.socket.destroy(), 1000)
}

function buildClosePayload(code, reason) {
const payload = Buffer.alloc(2 + Buffer.byteLength(reason))
payload.writeUInt16BE(code, 0)
payload.write(reason, 2)
return payload
}

function buildHeaderFrame(sampleRate) {
const header = Buffer.alloc(4)
header.writeInt32LE(sampleRate, 0)
return encodeFrame(2, header)
}

function lanAddresses() {
const addresses = []
const interfaces = os.networkInterfaces()
Object.keys(interfaces).forEach(name => {
interfaces[name].forEach(entry => {
if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address)
})
})
return addresses
}

function main() {
const server = http.createServer(handleRequest)
server.on('upgrade', handleUpgrade)
server.listen(port, '0.0.0.0', () => {
console.log('wifi-mic http ready on port ' + port)
console.log('mic page on this device: http://localhost:' + port)
const addresses = lanAddresses()
if (addresses.length) {
addresses.forEach(address => console.log('listener page in lan: http://' + address + ':' + port + '/listen'))
} else {
console.log('no lan ipv4 yet, connect wifi or hotspot and restart, listener page: http://DEVICE_IP:' + port + '/listen')
}
console.log('recordings dir: ' + recordingsDir)
console.log(accessKey ? 'access key required' : 'access key disabled')
})
if (tlsCertFile && tlsKeyFile) {
const tlsServer = https.createServer({ cert: fs.readFileSync(tlsCertFile), key: fs.readFileSync(tlsKeyFile) }, handleRequest)
tlsServer.on('upgrade', handleUpgrade)
tlsServer.listen(tlsPort, '0.0.0.0', () => {
console.log('wifi-mic https ready on port ' + tlsPort)
})
}
}

main()
