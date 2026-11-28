"""Drive an interactive command: answer each prompt, print what the terminal showed."""

import json
import os
import pty
import select
import subprocess
import sys
import time

master, slave = pty.openpty()
steps = json.loads(os.environ.pop("PROBE_STEPS"))
command = [os.environ.pop("PROBE_NODE"), os.environ.pop("PROBE_CLI")]
command += json.loads(os.environ.pop("PROBE_ARGS", "[]"))
process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave, env=os.environ)
output = b""


def read(timeout=0.1):
    global output
    if not select.select([master], [], [], timeout)[0]:
        return False
    output += os.read(master, 8192)
    return True


try:
    seen = 0
    for prompt, answer in steps:
        deadline = time.monotonic() + 15
        while prompt.encode() not in output[seen:]:
            assert time.monotonic() < deadline, "prompt timeout: " + prompt
            assert read() or process.poll() is None, "ended before: " + prompt
        seen = len(output)
        os.write(master, (answer + "\n").encode())
    process.wait(timeout=20)
    while read():
        pass
finally:
    if process.poll() is None:
        process.kill()
        process.wait()
    os.close(master)
    os.close(slave)
    sys.stdout.buffer.write(output)
    sys.stdout.flush()
sys.exit(process.returncode)
