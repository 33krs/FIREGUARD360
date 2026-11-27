const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadMailer(transport) {
  const source = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/smtp-mailer.ts"),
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
      fs.readFileSync(path.join(__dirname, "../apps/api/src/email.ts"), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText,
    { exports: email },
  );
  vm.runInNewContext(javascript, {
    exports,
    require: (name) => (name === "./email" ? email : transport),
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
