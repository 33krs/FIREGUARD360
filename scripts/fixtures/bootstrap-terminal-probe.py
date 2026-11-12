import os
import pty
import select
import signal
import subprocess
import termios
import time

SCRATCH = os.environ["PROBE_SCRATCH"]
CLI = os.environ["PROBE_CLI"]
MOCK = os.environ["PROBE_MOCK"]
PASSWORD = "ultra-secret-password"


def run(mode, action="password", args=None):
    args = args or []
    master, slave = pty.openpty()
    original = termios.tcgetattr(slave)
    trace = os.path.join(SCRATCH, "trace-" + mode + "-" + action)
    open(trace, "w").close()
    env = {
        **os.environ,
        "DATABASE_URL": "postgresql://private-user:url-secret@127.0.0.1:1/disposable",
        "NODE_OPTIONS": "--require " + MOCK,
        "TRACE": trace,
        "MODE": mode,
    }
    process = subprocess.Popen(
        ["node", CLI] + args, stdin=slave, stdout=slave, stderr=slave, env=env
    )
    output = b""

    def wait_for(prompt):
        nonlocal output
        deadline = time.monotonic() + 5
        while prompt not in output:
            assert time.monotonic() < deadline, (prompt, output, process.poll())
            if select.select([master], [], [], 0.1)[0]:
                output += os.read(master, 8192)

    try:
        if not args:
            wait_for(b"Organization ID: ")
            os.write(master, b"org-1\n")
            wait_for(b"Email: ")
            os.write(master, b" Mixed+Alias@Example.COM \n")
            wait_for(b"Account password")
            time.sleep(0.1)
            assert not termios.tcgetattr(slave)[3] & termios.ECHO
            if action == "ctrlc":
                os.write(master, b"\x03")
            elif action == "sigterm":
                process.send_signal(signal.SIGTERM)
            else:
                os.write(master, PASSWORD.encode() + b"\n")
        process.wait(timeout=8)
        while select.select([master], [], [], 0.1)[0]:
            output += os.read(master, 8192)
        assert termios.tcgetattr(slave) == original, "terminal not restored"
        text = output.decode()
        assert PASSWORD not in text and "url-secret" not in text and "private-user" not in text
        with open(trace) as result:
            events = result.read()
        expected = 0 if mode == "ok" and action == "password" and not args else 1
        assert process.returncode == expected, (mode, action, process.returncode, text)
        if action == "password" and not args:
            assert "create" in events
            if mode != "createfail":
                assert "disconnect" in events
        else:
            assert not events
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(master)
        os.close(slave)


def check_initial_eof(prompt):
    master, slave = pty.openpty()
    original = termios.tcgetattr(slave)
    env = {**os.environ, "DATABASE_URL": "postgresql://localhost/test"}
    process = subprocess.Popen(["node", CLI], stdin=slave, stdout=slave, stderr=slave, env=env)
    output = b""

    def wait_for(expected):
        nonlocal output
        deadline = time.monotonic() + 5
        while expected not in output:
            assert time.monotonic() < deadline, "prompt timeout"
            if select.select([master], [], [], 0.1)[0]:
                output += os.read(master, 8192)

    try:
        wait_for(b"Organization ID: ")
        if prompt == "email":
            os.write(master, b"org-1\n")
            wait_for(b"Email: ")
        os.write(master, b"\x04")
        process.wait(timeout=8)
        while select.select([master], [], [], 0.1)[0]:
            output += os.read(master, 8192)
        assert process.returncode == 1, (prompt, process.returncode)
        assert b"Bootstrap failed." in output
        assert b"Administrator provisioned." not in output
        assert termios.tcgetattr(slave) == original
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(master)
        os.close(slave)


for prompt in ["organization", "email"]:
    check_initial_eof(prompt)
for mode in ["ok", "fail", "createfail", "disconnectfail"]:
    run(mode)
for action in ["ctrlc", "sigterm"]:
    run("ok", action)
run("ok", "args", ["--password=" + PASSWORD])
piped = subprocess.run(
    ["node", CLI],
    input=PASSWORD,
    text=True,
    capture_output=True,
    env={**os.environ, "DATABASE_URL": "postgresql://url-secret@localhost/test"},
    check=False,
)
assert piped.returncode == 1 and "interactive terminal" in piped.stderr
assert PASSWORD not in piped.stderr + piped.stdout
