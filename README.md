# WiFi Mic

> *Turn any phone into a live microphone the whole network can hear. 🎙️📡*

![Node.js](https://img.shields.io/badge/Node.js-339933.svg?style=flat-square&logo=Node.js&logoColor=white)  ![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E.svg?style=flat-square&logo=JavaScript&logoColor=black)  ![WebSocket](https://img.shields.io/badge/WebSocket-010101.svg?style=flat-square&logo=Socket.io&logoColor=white)  ![Android](https://img.shields.io/badge/Android-3DDC84.svg?style=flat-square&logo=Android&logoColor=white)  ![License](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)

## Overview

WiFi Mic turns any phone browser into a live network microphone. The phone captures audio, streams it over WebSocket to a zero-dependency Node server, and the server records a WAV file while rebroadcasting the stream to any number of listeners in real time. It runs on a computer, on the recording phone itself via Termux, or on a cloud VPS, and it reaches the internet through a tunnel.

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Protocol](#protocol)
- [Contributing](#contributing)
- [License](#license)

---

## Features

|      | Component             | Details                                                                                                                                                                                                                  |
| :--- | :-------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📡  | **Streaming**         | <ul><li>Live 16-bit mono PCM over WebSocket</li><li>2048-sample chunks, roughly 43 ms each</li><li>Any number of simultaneous listeners</li></ul>                                                                           |
| 🎙️  | **Capture**           | <ul><li>Raw microphone input via AudioWorklet</li><li>Echo cancellation, noise suppression and AGC disabled for unprocessed audio</li><li>Actual device sample rate forwarded to the server</li></ul>                        |
| 💾  | **Recording**         | <ul><li>Every session saved as a standard WAV file</li><li>16-bit PCM mono at the controller sample rate</li><li>Stored in recordings/ as session-TIMESTAMP.wav</li></ul>                                                    |
| 📱  | **Phone Hosting**     | <ul><li>Runs on the recording phone through Termux, no computer required</li><li>localhost capture is a secure context, no flags or certificates needed</li><li>Listener joins by plain URL over LAN or hotspot</li></ul>      |
| 🌐  | **Access Modes**      | <ul><li>LAN via the Chrome insecure-origin flag</li><li>HTTPS with a self-signed certificate</li><li>Public URL via a cloudflared or ngrok tunnel</li><li>Cloud VPS with a domain and Caddy</li></ul>                         |
| 🔐  | **Security**          | <ul><li>Optional access key via the KEY environment variable</li><li>Second microphone rejected with close code 1013</li><li>Text frames treated as a protocol violation and closed</li></ul>                                |
| ⚡️  | **Zero Dependencies** | <ul><li>RFC 6455 WebSocket implemented on plain Node http and crypto</li><li>Handshake, masking, fragmentation, ping and pong</li><li>No npm install, no build step, nothing to install on the phone</li></ul>                |
| 🔋  | **Endurance**         | <ul><li>Screen wake lock held while broadcasting</li><li>Termux wake lock guidance for background Node on a phone host</li></ul>                                                                                             |

---

## Project Structure

```
└── wifi-mic/
    ├── public/
    │   ├── controller.html
    │   ├── listener.html
    │   └── worklet.js
    ├── LICENSE
    ├── README.md
    └── server.js
```

---

## Getting Started

### Prerequisites

- Node.js 16+ on any host: a computer, a VPS, or Termux on Android 7+
- A browser on the recording device (Chrome recommended) and a browser on each listener

### Installation

On a computer or a VPS:

```
cd wifi-mic
node server.js
```

On the recording phone with Termux:

```
pkg update
pkg install nodejs
termux-setup-storage
cp -r /storage/emulated/0/Download/wifi-mic ~/
cd ~/wifi-mic
node server.js
```

The startup log prints the controller address (localhost) and every LAN address for listeners.

### Usage

**Broadcast** — on the recording device open http://localhost:8080, tap Start broadcasting and allow microphone access. Keep the tab in the foreground and run termux-wake-lock in Termux when the server lives on the phone.

**Listen** — open the address the server printed, for example http://192.168.43.1:8080/listen, and tap Start listening.

**Access from another device** — browsers allow microphone capture only from secure origins, and localhost is always secure. For a LAN IP, add http://DEVICE-IP:8080 to the Chrome flag Insecure origins treated as secure, or run HTTPS mode:

```
openssl req -x509 -newkey rsa:2048 -days 365 -nodes -keyout cert.key -out cert.crt -subj /CN=wifi-mic
TLS_CERT=cert.crt TLS_KEY=cert.key node server.js
```

Then open https://DEVICE-IP:8443 and accept the certificate warning.

**Internet** — expose the server through a tunnel:

```
cloudflared tunnel --url http://localhost:8080
```

**Protect** — require a key whenever the server is reachable from the internet:

```
KEY=my-secret node server.js
```

Then append ?key=my-secret to the controller and listener URLs.

---

## Configuration

| Variable       | Default      | Purpose                         |
| :------------- | :----------- | :------------------------------ |
| PORT           | 8080         | HTTP listen port                |
| TLS_PORT       | 8443         | HTTPS listen port               |
| TLS_CERT       | unset        | Certificate file for HTTPS mode |
| TLS_KEY        | unset        | Private key file for HTTPS mode |
| KEY            | unset        | Access key for both endpoints   |
| RECORDINGS_DIR | ./recordings | WAV storage directory           |

---

## Protocol

- GET / — controller page
- GET /listen — listener page
- WS /ws/mic?rate=HZ — controller uplink, binary frames of 16-bit mono PCM, rate is the PCM sample rate
- WS /ws/listen — listener downlink, first frame is a 4-byte little-endian sample rate, following frames are raw PCM chunks of 2048 samples

---

## Contributing

- [Report Issues](../../issues)
- [Submit Pull Requests](../../pulls)
- [Discussions](../../discussions)

---

## License

Distributed under the [MIT](LICENSE) license.
