#!/usr/bin/env python3
"""Serve the app over HTTPS on the home network, so a phone can use its camera.

The certificate is self-signed: the phone shows a warning the first time.
"""
import http.server, os, socket, ssl, subprocess, sys
from functools import partial

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8443

s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    s.connect(("192.0.2.1", 9))  # sends nothing; only picks the network address
    ip = s.getsockname()[0]
except OSError:
    ip = "127.0.0.1"
finally:
    s.close()

certs = os.path.join(HERE, ".cert")
os.makedirs(certs, mode=0o700, exist_ok=True)
key, crt = os.path.join(certs, f"{ip}.key"), os.path.join(certs, f"{ip}.crt")
if not (os.path.exists(crt) and os.path.exists(key)):
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365", "-subj", "/CN=signsense",
                    "-addext", f"subjectAltName=IP:{ip},DNS:localhost", "-keyout", key, "-out", crt], check=True, stderr=subprocess.DEVNULL)

handler = partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(HERE, "docs"))
httpd = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(crt, key)
httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True, do_handshake_on_connect=False)
print(f"On the phone (same Wi-Fi), open:  https://{ip}:{PORT}/\nPress Ctrl+C to stop.")
try:
    httpd.serve_forever()
except KeyboardInterrupt:
    pass
