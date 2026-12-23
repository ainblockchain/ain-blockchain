const { expect } = require('chai');
const { RuleSafety, getRuleSafety, areSafeParamNames } = require('../../db/rule-guard');
const { isValidWriteRule } = require('../../db/state-util');
const DB = require('../../db');

const HOSTILE = [
  'auth.constructor.constructor("globalThis.__pwned = 1")()',
  '(auth.constructor.constructor("return 1")(), true)',
  'auth["constructor"]["constructor"]("return 1")()',
  'auth["con" + "structor"]',
  'auth[`constructor`]',
  'auth[newData]',
  'auth?.constructor?.constructor("return 1")()',
  'auth.\\u0063onstructor.\\u0063onstructor("return 1")()',
  'util.isDict.constructor("return 1")()',
  'util.constructor.constructor("return 1")()',
  'getValue.call.call(newData)',
  'getValue.bind(null)()',
  'getValue`x`',
  'new (auth.constructor)()',
  'data.__proto__ === null',
  '[auth.constructor].map(newData)',
  'newData.run()',
  'newData()',
  '{ get a() { return 1 } }.a',
  '({ ...auth })',
  '[...parsedValuePath]',
  '/(a+)+$/.test(newData)',
  'import("fs")',
  'async () => 1',
  'class { static x() {} }',
  'delete auth.addr',
  'auth.addr++',
  'auth.addr ||= 1',
  'true; auth.constructor',
  'true; while (true) {}',
];
const ORDINARY = [
  'true', 'auth.addr === $user_addr;', "auth.addr === getValue('/apps/a/b/' + $user_addr + '/x')",
  "auth.addr === String($workerId).split(':')[1]", "['a','b'].includes(newData.op) && newData.id.length <= 512",
  'util.isAppAdmin(`a`, auth.addr, getValue) === true', "evalOwner('/a', 'write_owner', auth) === true",
  'data === null ? util.isDict(newData) : !util.isEmpty(newData)',
  'auth.addr === util.getOwnerAddress()',
];

describe('rule-guard', () => {
  for (const rule of HOSTILE) {
    it(`refuses ${rule}`, () => {
      expect(getRuleSafety(rule)).to.not.equal(RuleSafety.SAFE);
      const db = Object.create(DB.prototype);
      const out = db.evalWriteRuleConfig({ write: rule }, {}, null, {}, { addr: '0x' }, 1, 1, 1, []);
      expect(out.evalResult).to.equal(undefined);
      expect(out.code).to.equal(12105);
      expect(globalThis.__pwned).to.equal(undefined);
    });
  }
  for (const rule of ORDINARY) {
    it(`accepts ${rule}`, () => {
      expect(getRuleSafety(rule)).to.equal(RuleSafety.SAFE);
      expect(isValidWriteRule({ $user_addr: true, $workerId: true }, rule)).to.equal(true);
    });
  }
  it('refuses to store an unsafe rule but keeps accepting an unparsable one', () => {
    expect(isValidWriteRule({}, HOSTILE[0])).to.equal(false);
    expect(isValidWriteRule({}, 'auth.addr === ')).to.equal(true);
  });
  it('refuses a path variable that carries code', () => {
    expect(areSafeParamNames(['$a', '$user_addr', '$0'])).to.equal(true);
    for (const name of ['$a=process.exit()', '$a,b', '{$a}', '$a/**/', '$a\n']) {
      expect(areSafeParamNames([name]), name).to.equal(false);
    }
  });
});
