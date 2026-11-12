import os
import pty
import select
import subprocess
import termios
import time

master, slave = pty.openpty()
original = termios.tcgetattr(slave)
password = os.environ.pop("PROBE_PASSWORD")
organization = os.environ.pop("PROBE_ORGANIZATION")
email = os.environ.pop("PROBE_EMAIL")
expected = int(os.environ.pop("PROBE_EXPECTED"))
node = os.environ.pop("PROBE_NODE")
process = subprocess.Popen(
    [node, os.environ["PROBE_CLI"]], stdin=slave, stdout=slave, stderr=slave, env=os.environ
)
output = b""


def wait_for(prompt):
    global output
    deadline = time.monotonic() + 8
    while prompt not in output:
        assert time.monotonic() < deadline, "prompt timeout"
        if select.select([master], [], [], 0.1)[0]:
            output += os.read(master, 8192)


try:
    wait_for(b"Organization ID: ")
    os.write(master, (organization + "\n").encode())
    wait_for(b"Email: ")
    os.write(master, (email + "\n").encode())
    wait_for(b"Account password")
    time.sleep(0.1)
    assert not termios.tcgetattr(slave)[3] & termios.ECHO
    os.write(master, (password + "\n").encode())
    process.wait(timeout=10)
    while select.select([master], [], [], 0.1)[0]:
        output += os.read(master, 8192)
    assert process.returncode == expected
    assert termios.tcgetattr(slave) == original
    assert password.encode() not in output
    assert os.environ["DATABASE_URL"].encode() not in output
finally:
    if process.poll() is None:
        process.kill()
        process.wait()
    os.close(master)
    os.close(slave)
