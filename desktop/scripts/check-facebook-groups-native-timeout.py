"""Smoke test an isolated unauthenticated browser profile; no posting or user data."""
import json
import os
import secrets
import selectors
import shutil
import subprocess
import tempfile
import time
root = tempfile.mkdtemp(prefix='lumina-groups-timeout-')
profile = os.path.join(root, 'personal-browser', 'messenger', secrets.token_hex(16))
os.makedirs(profile)
binary = os.path.abspath('src-tauri/target/debug/lumina-browser')
process = subprocess.Popen([binary, profile], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
selector = selectors.DefaultSelector()
selector.register(process.stdout, selectors.EVENT_READ)
buffer = b''
def read_lines(wait):
    global buffer
    if selector.select(wait):
        buffer += os.read(process.stdout.fileno(), 65536)
    lines = buffer.split(b'\n')
    buffer = lines.pop()
    return [line.decode('utf-8') for line in lines if line]
def send(message):
    process.stdin.write((json.dumps(message) + '\n').encode())
    process.stdin.flush()
try:
    send({'url':'https://www.facebook.com/messages/', 'hosts':['facebook.com','messenger.com','meta.com','fbcdn.net'], 'script':'', 'mode':'headless'})
    deadline = time.monotonic() + 45
    ready = False
    while time.monotonic() < deadline and not ready:
        ready = 'ready' in read_lines(1)
        if process.poll() is not None: raise RuntimeError('browser exited before ready')
    if not ready: raise RuntimeError('browser failed to start')
    send({'command':'sync_facebook_groups'})
    deadline = time.monotonic() + 43
    outcome = None
    while time.monotonic() < deadline and not outcome:
        send({'command':'eval','script':'void 0'})
        for line in read_lines(0.1):
            message = json.loads(line)
            if message.get('kind') in ('group-sync-error', 'group-sync-result'): outcome = message['kind']
        if process.poll() is not None: raise RuntimeError('browser unexpectedly exited')
    if outcome != 'group-sync-error': raise RuntimeError(f'expected unauthenticated error, got {outcome!r}')
    print('PASS: busy native browser returns an unauthenticated error without stalling')
finally:
    if process.poll() is None:
        send({'command':'close'})
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired: process.kill(); process.wait()
    try: subprocess.run([binary,'--erase',profile],timeout=20,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
    finally: shutil.rmtree(root,ignore_errors=True)
