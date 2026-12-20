/** Small closed arithmetic grammar for JSON answer fields. No names resolve outside this parser. */
type Fraction = readonly [numerator: bigint, denominator: bigint];
const maxLength = 2048;
const maxDepth = 32;
const maxOperations = 256;
const maxArguments = 64;
const maxDigits = 32;
const maxPrecision = 18n;
const bound = 10n ** 128n;
const magnitude = (value: bigint) => value < 0n ? -value : value;

function fraction(n: bigint, d = 1n): Fraction {
  if (!d) throw new RangeError('Division by zero');
  if (!n) return [0n, 1n];
  if (d < 0n) { n = -n; d = -d; }
  let a = magnitude(n), b = d;
  while (b) [a, b] = [b, a % b];
  n /= a;
  d /= a;
  if (magnitude(n) >= bound || d >= bound) throw new RangeError('Intermediate fraction too large');
  return [n, d];
}

function decimal(text: string): Fraction {
  const [whole, tail = ''] = text.split('.');
  if (whole.length + tail.length > maxDigits) throw new RangeError('Decimal literal too long');
  return fraction(BigInt(whole + tail), 10n ** BigInt(tail.length));
}

function combine(op: string, [a, b]: Fraction, [c, d]: Fraction): Fraction {
  switch (op) {
    case '+': return fraction(a * d + b * c, b * d);
    case '-': return fraction(a * d - b * c, b * d);
    case '*': return fraction(a * c, b * d);
    case '/': return fraction(a * d, b * c);
    default: throw new SyntaxError('Invalid arithmetic operator');
  }
}

function round([n, d]: Fraction, [digits, divisor]: Fraction = [0n, 1n]): Fraction {
  if (divisor !== 1n || magnitude(digits) > maxPrecision) throw new RangeError('Invalid rounding precision');
  const scale = 10n ** magnitude(digits);
  if (digits >= 0n) n *= scale;
  else d *= scale;
  let q = n / d;
  if (2n * magnitude(n % d) >= d) q += n < 0n ? -1n : 1n;
  return digits >= 0n ? fraction(q, scale) : fraction(q * scale);
}

function call(name: string, args: Fraction[]): Fraction {
  if (name === 'sum') return args.reduce((a, b) => combine('+', a, b));
  if (name === 'min' || name === 'max') {
    return args.reduce((a, b) => {
      const smaller = a[0] * b[1] < b[0] * a[1];
      return smaller === (name === 'min') ? a : b;
    });
  }
  if (name === 'round' && args.length <= 2) return round(args[0], args[1]);
  if (args.length !== 1) throw new SyntaxError('Invalid function arity');
  const [n, d] = args[0];
  switch (name) {
    case 'abs': return [magnitude(n), d];
    case 'ceil': return fraction(n / d + (n % d > 0n ? 1n : 0n));
    case 'floor': return fraction(n / d - (n % d < 0n ? 1n : 0n));
    default: throw new SyntaxError('Unsupported arithmetic function');
  }
}

// Only this boundary converts to binary64. Rounding each BigInt separately
// would lose precision even for a common value such as a multi-digit price.
function asNumber([n, d]: Fraction): number {
  const a = magnitude(n);
  if (a > BigInt(Number.MAX_SAFE_INTEGER) * d) throw new RangeError('Result exceeds safe range');
  if (d === 1n) return Number(n);
  // Retain 53 significant bits and round the exact remainder to nearest, ties to even.
  // Bounded fractions cannot underflow or require a negative shift.
  let shift = 52 + d.toString(2).length - a.toString(2).length;
  if ((a << BigInt(shift)) < (d << 52n)) shift++;
  const scaled = a << BigInt(shift);
  let q = scaled / d;
  const twice = 2n * (scaled % d);
  if (twice > d || (twice === d && q % 2n)) q++;
  const value = Number(q) * 2 ** -shift;
  if (Number.isInteger(value)) throw new RangeError('Fractional part lost at number boundary');
  return n < 0n ? -value : value;
}

// A civil date has no time zone. Reject normalized dates such as April 31.
function dayNumber(year:number, month:number, day:number) {
  const date = new Date(0);
  date.setUTCFullYear(year,month-1,day);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month-1 || date.getUTCDate() !== day) {
    throw new RangeError('Invalid Gregorian date');
  }
  return date.getTime() / 86_400_000;
}

function elapsedDays(args:Fraction[]):Fraction {
  const values = args.map(([n,d])=>{
    if (d !== 1n || n < 1n || n > 9999n) throw new RangeError('Expected positive integer date components');
    return Number(n);
  });
  let days: number;
  if (values.length === 6) {
    const [y,m,d,endYear,endMonth,endDay] = values;
    days = dayNumber(endYear,endMonth,endDay) - dayNumber(y,m,d);
  } else if (values.length === 4) {
    const [m,d,endMonth,endDay] = values;
    const span = (y:number)=>dayNumber(y,endMonth,endDay) - dayNumber(y,m,d);
    days = span(2000);
    if (days !== span(2001)) throw new RangeError('Year required across leap day');
  } else throw new SyntaxError('days requires two dates');
  if (days < 0) throw new RangeError('End precedes start');
  return [BigInt(days),1n];
}

/** The MCP calendar extension is opt-in so earlier compute contracts keep their grammar. */
export function calculate(expression: string, options?: {calendar?:boolean}): number {
  if (typeof expression !== 'string') throw new TypeError('Expected an expression string');
  if (expression.length > maxLength) throw new RangeError('Expression too long');
  // The final alternative preserves every unknown character so no invalid suffix is ignored.
  const tokens = expression.match(/\d+(?:\.\d+)?|\.\d+|[a-z]+|\S/g) ?? [];
  let position = 0, operations = 0;
  function spend() {
    if (++operations > maxOperations) throw new RangeError('Too many arithmetic operations');
  }
  function close() {
    if (tokens[position++] !== ')') throw new SyntaxError('Expected closing parenthesis');
  }
  function atom(depth: number): Fraction {
    if (depth > maxDepth) throw new RangeError('Expression nested too deeply');
    const symbol = tokens[position++];
    if (!symbol) throw new SyntaxError('Expected an operand');
    if (/^(?:\d|\.\d)/.test(symbol)) return decimal(symbol);
    if (symbol === '-') {
      spend();
      const [n, d] = atom(depth + 1);
      return [-n, d];
    }
    if (symbol === '(') {
      const value = addition(depth + 1);
      close();
      return value;
    }
    if (!/^[a-z]+$/.test(symbol) || tokens[position++] !== '(') throw new SyntaxError('Expected an arithmetic expression');
    const args: Fraction[] = [];
    for (;;) {
      spend();
      if (args.length === maxArguments) throw new RangeError('Too many function arguments');
      args.push(addition(depth + 1));
      if (tokens[position] !== ',') break;
      position++;
    }
    close();
    if (options?.calendar && symbol === 'days') return elapsedDays(args);
    return call(symbol, args);
  }
  function product(depth: number): Fraction {
    let value = atom(depth);
    while (tokens[position] === '*' || tokens[position] === '/') {
      spend();
      value = combine(tokens[position++], value, atom(depth));
    }
    return value;
  }
  function addition(depth: number): Fraction {
    let value = product(depth);
    while (tokens[position] === '+' || tokens[position] === '-') {
      spend();
      value = combine(tokens[position++], value, product(depth));
    }
    return value;
  }
  const value = addition(0);
  if (position !== tokens.length) throw new SyntaxError('Unexpected trailing input');
  return asNumber(value);
}

/** Expand exact {expr: string} wrappers in fields and immediate array elements only. */
export function computeFields(input: Record<string, unknown>): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected a JSON record');
  let count = 0, length = 0;
  function expand(value: unknown): unknown {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1) return value;
    const field = Object.getOwnPropertyDescriptor(value, 'expr');
    if (!field?.enumerable || typeof field.value !== 'string') return value;
    length += field.value.length;
    if (++count > 256 || length > 32768) throw new RangeError('Field computation budget exceeded');
    return calculate(field.value);
  }
  return Object.fromEntries(Object.entries(input).map(([key, value]) =>
    [key, Array.isArray(value) ? value.map(expand) : expand(value)]));
}
