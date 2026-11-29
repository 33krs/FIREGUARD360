const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadMailer(transport) {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/organizaciones/infraestructura/smtp-mailer.ts",
    ),
    "utf8",
  );
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  // The recipient rule is the real one; only the transport is simulated.
  const email = {};
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(
        path.join(__dirname, "../apps/api/src/common/email.ts"),
        "utf8",
      ),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText,
    { exports: email },
  );
  vm.runInNewContext(javascript, {
    exports,
    require: (name) => {
      if (name === "../../../common/email") return email;
      return name === "node:net" ? require(name) : transport;
    },
  });
  return exports;
}

test("SMTP delivery requires TLS, authenticates, and reports failures without secrets", async () => {
  let options;
  let message;
  const transport = {
    createTransport(config) {
      options = config;
      return {
        async sendMail(input) {
          message = input;
          return { accepted: [input.to], rejected: [] };
        },
      };
    },
  };
  const { createSmtpMailer } = loadMailer(transport);
  const mailer = createSmtpMailer({
    host: "smtp.example.test",
    port: 587,
    secure: false,
    user: "user",
    password: "secret",
    from: "sender@example.test",
  });
  await mailer.send({
    to: "recipient@example.test",
    subject: "Subject",
    text: "Body",
  });
  assert.equal(options.requireTLS, true);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(options.auth.pass, "secret");
  assert.equal(message.to, "recipient@example.test");
  assert.equal(message.from, "sender@example.test");
  message = undefined;
  await assert.rejects(
    mailer.send({
      to: "recipient@example.test,other@example.test",
      subject: "Subject",
      text: "Body",
    }),
    { message: "Email delivery failed" },
  );
  assert.equal(message, undefined);
  const failing = loadMailer({
    createTransport() {
      return {
        async sendMail() {
          throw new Error("secret");
        },
      };
    },
  }).createSmtpMailer({
    host: "smtp.example.test",
    port: 465,
    secure: true,
    user: "user",
    password: "secret",
    from: "sender@example.test",
  });
  await assert.rejects(
    failing.send({
      to: "recipient@example.test",
      subject: "Subject",
      text: "Body",
    }),
    { message: "Email delivery failed" },
  );
  const rejected = loadMailer({
    createTransport() {
      return {
        async sendMail() {
          return { accepted: [], rejected: ["recipient@example.test"] };
        },
      };
    },
  }).createSmtpMailer({
    host: "smtp.example.test",
    port: 465,
    secure: true,
    user: "user",
    password: "secret",
    from: "sender@example.test",
  });
  await assert.rejects(
    rejected.send({
      to: "recipient@example.test",
      subject: "Subject",
      text: "Body",
    }),
    { message: "Email delivery failed" },
  );
});

const SMTP_ENV = {
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_SECURE: "false",
  SMTP_USER: "user",
  SMTP_PASSWORD: "do-not-log",
  SMTP_FROM: "sender@example.test",
};

/** A mailer whose transport records its options and may fail. */
function configured(env, sendMail = async () => ({})) {
  const seen = {};
  const { createConfiguredSmtpMailer } = loadMailer({
    createTransport(options) {
      seen.options = options;
      return { sendMail };
    },
  });
  seen.mailer = createConfiguredSmtpMailer(env);
  return seen;
}

test("the SMTP settings come from the environment, with time limits", () => {
  for (const [secure, expected] of [
    ["true", true],
    ["false", false],
  ]) {
    const { options } = configured({ ...SMTP_ENV, SMTP_SECURE: secure });
    assert.equal(options.host, "smtp.example.test");
    assert.equal(options.port, 587);
    assert.equal(options.secure, expected);
    assert.equal(options.requireTLS, !expected);
    assert.equal(options.auth.user, "user");
    assert.equal(options.auth.pass, "do-not-log");
    // Without it the library skips login when a server does not offer AUTH.
    assert.equal(options.forceAuth, true);
    // Each must stay far below the five minutes after which a send is retried.
    assert.equal(options.connectionTimeout, 10_000);
    assert.equal(options.greetingTimeout, 10_000);
    assert.equal(options.dnsTimeout, 10_000);
    assert.equal(options.socketTimeout, 20_000);
  }
});

test("a missing or invalid SMTP setting is named, never its value", () => {
  for (const name of Object.keys(SMTP_ENV)) {
    assert.throws(() => configured({ ...SMTP_ENV, [name]: "" }), {
      message: `missing ${name}`,
    });
  }
  for (const [name, value] of [
    ["SMTP_PORT", "0"],
    ["SMTP_PORT", "65536"],
    ["SMTP_PORT", "0x19"],
    ["SMTP_PORT", "587 "],
    ["SMTP_SECURE", "yes"],
  ]) {
    assert.throws(() => configured({ ...SMTP_ENV, [name]: value }), {
      message: `invalid ${name}`,
    });
  }
});

test("the SMTP host and sender must have a usable form", () => {
  for (const [name, value] of [
    ["SMTP_HOST", "127.0.0.1"],
    ["SMTP_HOST", "::1"],
    ["SMTP_HOST", "mail_server"],
    ["SMTP_FROM", "FireGuard360 <no-reply@example.test>"],
    ["SMTP_FROM", '"FireGuard360, Chile" <no-reply@example.test>'],
  ]) {
    configured({ ...SMTP_ENV, [name]: value });
  }
  for (const [name, value] of [
    ["SMTP_HOST", " "],
    ["SMTP_HOST", "smtp://smtp.example.test"],
    ["SMTP_HOST", "smtp.example.test:587"],
    ["SMTP_FROM", " "],
    ["SMTP_FROM", "FireGuard360"],
    ["SMTP_FROM", "no-reply"],
    ["SMTP_FROM", "FireGuard360 <no-reply>"],
    ["SMTP_FROM", "a@example.test, b@example.test"],
    ["SMTP_FROM", "a@example.test <b@example.test>"],
    ["SMTP_FROM", '"FireGuard360 <no-reply@example.test>'],
    ["SMTP_FROM", 'FireGuard360" <no-reply@example.test>'],
    ["SMTP_FROM", "FireGuard (alertas <no-reply@example.test>"],
  ]) {
    assert.throws(() => configured({ ...SMTP_ENV, [name]: value }), {
      message: `invalid ${name}`,
    });
  }
});

test("a failed send keeps only the error and reply codes", async () => {
  for (const [error, reason] of [
    [{ code: "EAUTH", responseCode: 535 }, "EAUTH 535"],
    [{ code: "ETIMEDOUT" }, "ETIMEDOUT"],
    [{ code: "a@example.test", responseCode: "550 a" }, "unknown error"],
  ]) {
    const { mailer } = configured(SMTP_ENV, async () => {
      throw Object.assign(new Error("a@example.test"), error);
    });
    await assert.rejects(
      mailer.send({ to: "a@example.test", subject: "x", text: "x" }),
      { message: "Email delivery failed", reason },
    );
  }
});
