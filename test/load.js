// Loads the pure-logic Apps Script file into node for testing.
const fs = require('fs'), vm = require('vm'), path = require('path');
module.exports = function () {
  const ctx = { console };
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(__dirname, '../apps-script/Logic.gs'), 'utf8')
    .replace(/^const (\w+) =/gm, 'var $1 =');
  vm.runInContext(src, ctx);
  return ctx;
};
