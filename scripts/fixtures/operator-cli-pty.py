# Answers an operator command's prompts through a pseudoterminal, prints what it
# wrote and exits with its status.
import json
import os
import pty
import select
import subprocess
import sys
import time

steps = json.loads(os.environ.pop("PROBE_STEPS"))
node = os.environ.pop("PROBE_NODE")
master, slave = pty.openpty()
process = subprocess.Popen(
    [node, os.environ["PROBE_CLI"]], stdin=slave, stdout=slave, stderr=slave
)
output = b""


def read(wait):
    global output
    if select.select([master], [], [], wait)[0]:
        output += os.read(master, 8192)
        return True
    return False


try:
    for prompt, answer in steps:
        deadline = time.monotonic() + 8
        while prompt.encode() not in output:
            assert time.monotonic() < deadline, "prompt timeout: " + prompt
            read(0.1)
        os.write(master, (answer + "\n").encode())
    process.wait(timeout=10)
    while read(0.1):
        pass
    assert os.environ["DATABASE_URL"].encode() not in output
finally:
    if process.poll() is None:
        process.kill()
        process.wait()
    os.close(master)
    os.close(slave)

sys.stdout.write(output.decode(errors="replace"))
sys.exit(process.returncode)
