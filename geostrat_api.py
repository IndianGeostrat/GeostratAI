"""A loopback JSON API for the installed Geostrat Local AI model."""

import argparse
from errno import EADDRINUSE
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess


HOST = "127.0.0.1"
WORKSPACE_PORT = 8787
API_PORT = 8791
MODEL = "geostrat-local"
MAX_BODY = 128 * 1024
MAX_MESSAGE_LENGTH = 12_000
WORKSPACE_HELP = "Start Geostrat AI on this computer and wait for Local AI to become ready."
DEFAULT_SYSTEM = (
    "You are Geostrat AI. Give accurate, helpful answers in the user's language. "
    "Say when you are uncertain and do not invent sources."
)


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def service_status(port, route="/api/status"):
    connection = HTTPConnection(HOST, port, timeout=2)
    try:
        connection.request("GET", route)
        response = connection.getresponse()
        data = json.loads(response.read(MAX_BODY))
        if response.status in (200, 503) and isinstance(data, dict) and isinstance(data.get("ready"), bool):
            return data
    except (OSError, HTTPException, ValueError):
        pass
    finally:
        connection.close()
    return None


def start_workspace():
    if service_status(WORKSPACE_PORT) is not None:
        return
    node = shutil.which("node")
    if not node:
        node = Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe"
    app_dir = Path(__file__).resolve().parent
    try:
        subprocess.Popen(
            [str(node), str(app_dir / "local-chat-server.cjs")],
            cwd=app_dir, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except OSError:
        print(WORKSPACE_HELP, flush=True)


def parse_messages(payload):
    if not isinstance(payload, dict) or set(payload) not in ({"text"}, {"messages"}):
        raise APIError(400, "Send a JSON object containing text or messages.")
    if "text" in payload:
        messages = [{"role": "user", "content": payload["text"]}]
    else:
        messages = payload["messages"]
    if not isinstance(messages, list) or not 1 <= len(messages) <= 10:
        raise APIError(400, "Send one to ten messages, ending with a user message.")
    if not all(isinstance(message, dict) for message in messages):
        raise APIError(400, "Each message needs a role and text content.")
    if messages[0].get("role") != "system":
        messages = [{"role": "system", "content": DEFAULT_SYSTEM}, *messages]
    if len(messages) > 10 or messages[-1].get("role") != "user":
        raise APIError(400, "Send at most ten messages, including the system message, and end with a user message.")
    result = []
    for index, message in enumerate(messages):
        role = "system" if index == 0 else ("user" if index % 2 else "assistant")
        content = message.get("content")
        if message.get("role") != role or not isinstance(content, str) or not content.strip():
            raise APIError(400, "Use an optional system message followed by alternating user and assistant messages.")
        if len(content.encode("utf-16-le")) > MAX_MESSAGE_LENGTH * 2:
            raise APIError(400, "Use at most 12,000 characters per message.")
        result.append({"role": role, "content": content})
    return result


def read_completion(response):
    chunks = []
    for line in response:
        if not line.startswith(b"data:"):
            continue
        packet = line[5:].strip()
        if packet == b"[DONE]":
            text = "".join(chunks).strip()
            if text:
                return text
            break
        choices = json.loads(packet).get("choices", [])
        if choices:
            text = choices[0].get("delta", {}).get("content")
            if isinstance(text, str):
                chunks.append(text)
    raise APIError(502, "Local AI ended the response before returning a complete answer.")


def ask_local_ai(messages):
    upstream = HTTPConnection(HOST, WORKSPACE_PORT, timeout=240)
    try:
        body = json.dumps({"mode": "chat", "messages": messages}, ensure_ascii=False).encode("utf-8")
        if len(body) > MAX_BODY:
            raise APIError(413, "The conversation is too large. Start a new conversation or shorten the messages.")
        upstream.request("POST", "/api/chat", body=body, headers={
            "Content-Type": "application/json",
            "Origin": f"http://{HOST}:{WORKSPACE_PORT}",
        })
        response = upstream.getresponse()
        if response.status in (400, 429, 503):
            message = json.loads(response.read(MAX_BODY)).get("error", "Local AI could not process this request.")
            raise APIError(response.status, message)
        if response.status != 200 or response.headers.get_content_type() != "text/event-stream":
            raise APIError(502, "The Local AI workspace returned an unexpected response.")
        return read_completion(response)
    except TimeoutError as error:
        raise APIError(504, "Local AI took too long to answer. Try a shorter request.") from error
    except ConnectionRefusedError as error:
        raise APIError(503, WORKSPACE_HELP) from error
    except (OSError, HTTPException, ValueError, AttributeError) as error:
        raise APIError(502, "The API could not complete the request to Local AI.") from error
    finally:
        upstream.close()


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def check_local_client(self):
        if self.headers.get("Host") != f"{HOST}:{self.server.server_port}" or "Origin" in self.headers:
            self.send_json(403, {"error": "Use the loopback API from a program on this computer."})
            return False
        return True

    def do_GET(self):
        if not self.check_local_client():
            return
        if self.path != "/health":
            return self.send_json(404, {"error": "Use GET /health or POST /api/chat."})
        status = service_status(WORKSPACE_PORT)
        ready = status is not None and status["ready"]
        self.send_json(200 if ready else 503, {"ready": ready, "model": MODEL})

    def do_POST(self):
        if not self.check_local_client():
            return
        if self.path != "/api/chat":
            return self.send_json(404, {"error": "Use POST /api/chat."})
        if self.headers.get_content_type() != "application/json":
            return self.send_json(415, {"error": "Use Content-Type: application/json."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                raise APIError(413 if length > MAX_BODY else 400, "Send a JSON body of up to 128 KB.")
            messages = parse_messages(json.loads(self.rfile.read(length)))
            text = ask_local_ai(messages)
        except APIError as error:
            return self.send_json(error.status, {"error": str(error)})
        except (ValueError, RecursionError):
            return self.send_json(400, {"error": "Send valid JSON text."})
        except TimeoutError:
            return self.send_json(408, {"error": "The API did not receive the request body in time."})
        self.send_json(200, {"text": text, "model": MODEL})

    def setup(self):
        super().setup()
        self.connection.settimeout(10)


class APIServer(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start-workspace", action="store_true", help="Start the Local AI workspace if it is closed.")
    args = parser.parse_args()
    try:
        server = APIServer((HOST, API_PORT), Handler)
    except OSError as error:
        if error.errno in (EADDRINUSE, 10013, 10048):
            status = service_status(API_PORT, "/health")
            if status and status.get("model") == MODEL:
                print(f"Geostrat AI API is already listening at http://{HOST}:{API_PORT}", flush=True)
                return
        parser.exit(1, f"Could not start the Geostrat AI API. {error}\n")
    with server:
        if args.start_workspace:
            start_workspace()
        print(f"Geostrat AI API is listening at http://{HOST}:{API_PORT}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
