const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = path.resolve(__dirname, "../../apps/api/src");

/** Load one API source file, answering each of its imports by specifier. */
function load(file, modules = {}) {
  const code = ts.transpileModule(
    fs.readFileSync(path.join(source, file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    },
  ).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    process: { env: {} },
    require: (name) => {
      if (!(name in modules)) throw new Error(`Unexpected import ${name}`);
      return modules[name];
    },
  });
  return exports;
}

/**
 * Values made inside the loaded code have another realm's prototypes. A bigint,
 * which JSON refuses, is written as it would be typed.
 */
const plain = (value) =>
  JSON.parse(
    JSON.stringify(value, (_key, entry) =>
      typeof entry === "bigint" ? `${entry}n` : entry,
    ),
  );

/** Whether a row matches the equality, `{ not }`, `{ in }` and `OR` filters the code uses. */
function matches(row, where = {}) {
  return Object.entries(where).every(([field, expected]) => {
    if (field === "OR") return expected.some((one) => matches(row, one));
    // A column left out of a row is NULL.
    const value = row[field] ?? null;
    if (expected === null) return value === null;
    if (typeof expected !== "object") return row[field] === expected;
    return "in" in expected
      ? expected.in.includes(value)
      : value !== expected.not;
  });
}

/**
 * Enough of one organization's transaction for the inventory rules: a table
 * per delegate, kept in memory, and a log of the order things happened in.
 * Like `inOrganization`, it only reaches the rows of the organization named.
 * `defaults` gives a table what the database fills in by itself, such as a
 * moment, to each row created.
 */
function fakeDatabase(tables, defaults = {}) {
  const log = [];
  const audit = [];
  const transactions = [];
  let next = 0;
  let scope;
  const visible = (name, where) =>
    tables[name].filter(
      (row) => row.organizationId === scope && matches(row, where),
    );
  const delegate = (name) => ({
    findMany: async ({ where, select, orderBy, take } = {}) => {
      log.push([`${name}.findMany`, plain({ where, orderBy, take })]);
      return visible(name, where).map((row) => pick(row, select));
    },
    findFirst: async ({ where, select } = {}) => {
      log.push([`${name}.findFirst`, plain(where ?? {})]);
      const [row] = visible(name, where);
      return row ? pick(row, select) : null;
    },
    create: async ({ data, select }) => {
      log.push([`${name}.create`, plain(data)]);
      const row = { id: `new-${++next}`, ...defaults[name]?.(), ...data };
      tables[name].push(row);
      return pick(row, select);
    },
    update: async ({ where, data, select }) => {
      log.push([`${name}.update`, plain({ where, data })]);
      const [row] = visible(name, where);
      Object.assign(row, data);
      return pick(row, select);
    },
  });
  const tx = Object.fromEntries(
    Object.keys(tables).map((name) => [name, delegate(name)]),
  );
  const db = {
    $transaction: async (work, options) => {
      transactions.push(options);
      return work(tx);
    },
  };
  return {
    db,
    tx,
    tables,
    log,
    audit,
    transactions,
    modules: {
      "../../auditoria": {
        recordAudit: async (_tx, entry) => {
          log.push(["audit", entry.action]);
          audit.push(plain(entry));
        },
        recordAudits: async (_tx, entries) => {
          log.push(["audit.many", entries.length]);
          audit.push(...entries.map(plain));
        },
      },
      "../../../common/organization-scope": {
        inOrganization: (database, organizationId, work, options) => {
          scope = organizationId;
          return database.$transaction(work, options);
        },
        WAIT_LIMITS: { maxWait: 60_000, timeout: 60_000 },
      },
    },
  };
}

const pick = (row, select) =>
  select
    ? Object.fromEntries(
        Object.keys(select)
          .filter((field) => select[field])
          .map((field) => [field, row[field]]),
      )
    : { ...row };

module.exports = { fakeDatabase, load, plain };
