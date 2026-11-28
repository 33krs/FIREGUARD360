const { Buffer } = require("node:buffer");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tls = require("node:tls");
const { setTimeout: delay } = require("node:timers/promises");

/** A certificate for 127.0.0.1 that only this process trusts. */
function testCertificate() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-smtp-"));
  try {
    const key = path.join(directory, "key.pem");
    const cert = path.join(directory, "cert.pem");
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-nodes", "-days", "1"],
        ...["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"],
        ...["-subj", "/CN=127.0.0.1"],
        ...["-addext", "subjectAltName=IP:127.0.0.1"],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert, "utf8") };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** Just enough SMTP over TLS to receive mail. */
async function listen(credentials, expected) {
  const state = { mails: [], rejected: new Set(), slow: new Set(), data: 0 };
  const server = tls.createServer(credentials, (socket) => {
    let buffer = "";
    let lines = null;
    let envelope = { to: [] };
    let login;
    const reply = (text) => socket.write(`${text}\r\n`);
    const address = (line) => line.slice(line.indexOf("<") + 1).split(">")[0];
    const command = async (line) => {
      if (lines) {
        if (line !== ".") return lines.push(line.replace(/^\./, ""));
        const raw = lines.join("\r\n");
        lines = null;
        state.data += 1;
        if (envelope.to.some((to) => state.slow.has(to))) await delay(1500);
        state.mails.push({ ...envelope, login, raw });
        return reply("250 queued");
      }
      const verb = line.split(" ")[0].toUpperCase();
      if (verb === "EHLO") {
        return reply(
          state.hideAuth ? "250 test" : "250-test\r\n250 AUTH PLAIN",
        );
      }
      if (verb === "AUTH") {
        const [, user, password] = Buffer.from(line.split(" ")[2], "base64")
          .toString("utf8")
          .split("\0");
        login = { user, password };
        return reply(password === expected ? "235 ok" : "535 no");
      }
      if (verb === "MAIL") envelope = { from: address(line), to: [] };
      if (verb === "RCPT") {
        const to = address(line);
        if (state.rejected.has(to)) return reply(`550 ${to} is unknown`);
        envelope.to.push(to);
      }
      if (verb === "DATA") {
        lines = [];
        return reply("354 go on");
      }
      if (verb === "QUIT") return socket.end("221 bye\r\n");
      return reply("250 ok");
    };
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        command(line);
      }
    });
    reply("220 test");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, port: server.address().port, server };
}

const bytes = (text) =>
  Buffer.from(
    text.replace(/=([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
    "latin1",
  ).toString("utf8");

/** Decode the subject and the plain-text body of a received message. */
function readMail(raw) {
  const split = raw.indexOf("\r\n\r\n");
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, " ");
  const body = raw.slice(split + 4);
  const header = (name) =>
    new RegExp(`^${name}: (.*)$`, "im").exec(headers)?.[1] ?? "";
  const subject = header("Subject")
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, kind, value) =>
      kind.toUpperCase() === "B"
        ? Buffer.from(value, "base64").toString("utf8")
        : bytes(value.replace(/_/g, " ")),
    );
  const encoding = header("Content-Transfer-Encoding").toLowerCase();
  const text =
    encoding === "base64"
      ? Buffer.from(body, "base64").toString("utf8")
      : encoding === "quoted-printable"
        ? bytes(body.replace(/=\r\n/g, ""))
        : body;
  return {
    type: header("Content-Type"),
    subject,
    text: text.replace(/\r\n/g, "\n"),
  };
}

/**
 * Start an SMTP server that accepts `password`, and trust its certificate in
 * this process. Another process needs `credentials.cert` in NODE_EXTRA_CA_CERTS.
 */
async function startSmtpServer(password) {
  const credentials = testCertificate();
  tls.setDefaultCACertificates([
    ...tls.getCACertificates("default"),
    credentials.cert,
  ]);
  const smtp = await listen(credentials, password);
  return { ...smtp, credentials };
}

module.exports = { readMail, startSmtpServer };
