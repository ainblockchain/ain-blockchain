const espree = require('espree');

// Write rules are stored by app owners and evaluated by every node with `new Function`. The token
// whitelist in isValidWriteRule() only looks at top-level identifiers, so property access such as
// `auth.constructor.constructor("...")()` reaches the Function constructor and runs arbitrary code.
// This guard parses the rule and accepts only the expression forms listed below.
const ECMA_VERSION = 12;
const CODE_PREFIX = '"use strict"; return ';
const MAX_CACHED_RULES = 10000;
const PARAM_NAME_REGEX = /^\$[A-Za-z0-9_$]*$/;

const CALLABLE_IDENTIFIERS = new Set([
  'getValue', 'getRule', 'getFunction', 'getOwner', 'evalRule', 'evalOwner',
  'Number', 'String', 'Boolean',
]);
const CALLABLE_VALUE_METHODS = new Set([
  'charAt', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'slice', 'split', 'startsWith',
  'substring', 'toLowerCase', 'toUpperCase', 'trim',
]);
const FORBIDDEN_PROPERTIES = new Set([
  '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', '__proto__',
  'apply', 'arguments', 'bind', 'call', 'callee', 'caller', 'constructor', 'prototype',
]);
const BINARY_OPERATORS = new Set([
  '===', '!==', '==', '!=', '<', '<=', '>', '>=', '+', '-', '*', '/', '%', '**',
]);
const UNARY_OPERATORS = new Set(['!', '-', '+', 'typeof']);

const cache = new Map();

function isSafeProperty(node) {
  if (!node.computed) {
    return node.property.type === 'Identifier' && !FORBIDDEN_PROPERTIES.has(node.property.name);
  }
  if (node.property.type !== 'Literal') {
    return false;
  }
  const key = node.property.value;
  return typeof key === 'number' || (typeof key === 'string' && !FORBIDDEN_PROPERTIES.has(key));
}

function isSafeCallee(callee) {
  if (callee.type === 'Identifier') {
    return CALLABLE_IDENTIFIERS.has(callee.name);
  }
  if (callee.type !== 'MemberExpression' || callee.computed || !isSafeProperty(callee)) {
    return false;
  }
  if (callee.object.type === 'Identifier' && callee.object.name === 'util') {
    // A method that does not exist fails when called, with the same error as before.
    return true;
  }
  return CALLABLE_VALUE_METHODS.has(callee.property.name) && isSafeNode(callee.object);
}

function isSafeNode(node) {
  switch (node.type) {
    case 'Literal':
      return !node.regex && node.bigint === undefined;
    case 'Identifier':
      return true; // Names are restricted by isValidWriteRule(); an unknown name throws when read.
    case 'TemplateLiteral':
      return node.expressions.every(isSafeNode);
    case 'ArrayExpression':
      return node.elements.every((element) => element !== null && isSafeNode(element));
    case 'UnaryExpression':
      return UNARY_OPERATORS.has(node.operator) && isSafeNode(node.argument);
    case 'BinaryExpression':
      return BINARY_OPERATORS.has(node.operator) && isSafeNode(node.left) && isSafeNode(node.right);
    case 'LogicalExpression':
      return isSafeNode(node.left) && isSafeNode(node.right);
    case 'ConditionalExpression':
      return isSafeNode(node.test) && isSafeNode(node.consequent) && isSafeNode(node.alternate);
    case 'ChainExpression':
      return isSafeNode(node.expression);
    case 'MemberExpression':
      return isSafeProperty(node) && isSafeNode(node.object);
    case 'CallExpression':
      return isSafeCallee(node.callee) && node.arguments.every(isSafeNode);
    default:
      return false;
  }
}

const RuleSafety = { SAFE: 'SAFE', UNSAFE: 'UNSAFE', UNPARSABLE: 'UNPARSABLE' };

function classify(ruleString) {
  let ast;
  try {
    ast = espree.parse(CODE_PREFIX + ruleString, {
      ecmaVersion: ECMA_VERSION,
      ecmaFeatures: { globalReturn: true },
    });
  } catch (err) {
    return RuleSafety.UNPARSABLE;
  }
  // Exactly the directive and one return statement: `true; anything()` is not a rule. A trailing
  // semicolon only adds an empty statement when it is doubled.
  const [directive, statement, ...rest] = ast.body;
  if (!directive || !statement || statement.type !== 'ReturnStatement' || !statement.argument ||
      rest.some((extra) => extra.type !== 'EmptyStatement')) {
    return RuleSafety.UNSAFE;
  }
  try {
    return isSafeNode(statement.argument) ? RuleSafety.SAFE : RuleSafety.UNSAFE;
  } catch (err) {
    return RuleSafety.UNSAFE; // e.g. nesting deep enough to exhaust the stack
  }
}

function getRuleSafety(ruleString) {
  const cached = cache.get(ruleString);
  if (cached !== undefined) {
    return cached;
  }
  const safety = classify(ruleString);
  if (cache.size >= MAX_CACHED_RULES) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(ruleString, safety);
  return safety;
}

/** Parameter names are source text for `new Function` too: `$a=code` would be a default value. */
function areSafeParamNames(names) {
  return names.every((name) => PARAM_NAME_REGEX.test(name));
}

module.exports = { RuleSafety, getRuleSafety, areSafeParamNames };
