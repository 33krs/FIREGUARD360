const Module = require("node:module");
const fs = require("node:fs");
const original = Module._load;
Module._load = function (request, parent) {
  if (parent?.filename.endsWith("/cli/bootstrap-administrator.js")) {
    if (request === "../common/database")
      return {
        createDatabaseClient(url) {
          fs.appendFileSync(process.env.TRACE, "create\n");
          if (process.env.MODE === "createfail") throw Error(url);
          return {
            $disconnect: async () => {
              fs.appendFileSync(process.env.TRACE, "disconnect\n");
              if (process.env.MODE === "disconnectfail") throw Error(url);
            },
          };
        },
      };
    if (request === "../modules/organizaciones")
      return {
        bootstrapAdministrator: async (db, input) => {
          fs.appendFileSync(process.env.TRACE, JSON.stringify(input) + "\n");
          if (process.env.MODE === "fail")
            throw Error(input.password + " " + process.env.DATABASE_URL);
        },
      };
  }
  return original.apply(this, arguments);
};
