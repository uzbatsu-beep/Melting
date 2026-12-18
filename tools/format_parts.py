import re, sys, json
sys.stdout.reconfigure(encoding='utf-8')

# Форматирование литерала PARTS в MetalMelting.html. Запуск из корня проекта:
#   python tools/format_parts.py [входной MetalMelting.html] [выходной MetalMelting.formatted.html]
# Пишет отформатированный файл рядом и валидационный harness в TEMP; выходной файл
# применять только после node-сравнения EQUAL, node --check и регрессии (см. DEVELOPMENT_PLAN.md §2.8).
SRC = sys.argv[1] if len(sys.argv) > 1 else 'MetalMelting.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'MetalMelting.formatted.html'

text = open(SRC, encoding='utf-8', newline='').read()
start = text.index('const PARTS=')
lit_start = text.index('[', start)

# ---- low-level scanners ----
def scan_string(s, i):
    q = s[i]; i += 1; n = len(s)
    while i < n:
        c = s[i]
        if c == '\\':
            i += 2; continue
        if c == q:
            return i + 1
        i += 1
    raise ValueError('unterminated string')

def scan_template(s, i):
    n = len(s); i += 1  # past `
    while i < n:
        c = s[i]
        if c == '\\':
            i += 2; continue
        if c == '`':
            return i + 1
        if c == '$' and i + 1 < n and s[i+1] == '{':
            i += 2; depth = 1
            while i < n and depth > 0:
                c2 = s[i]
                if c2 in '"\'':
                    i = scan_string(s, i); continue
                if c2 == '`':
                    i = scan_template(s, i); continue
                if c2 == '{':
                    depth += 1
                elif c2 == '}':
                    depth -= 1
                i += 1
            continue
        i += 1
    raise ValueError('unterminated template')

def find_matching(s, i):
    # i at '['; return index just past matching ']'
    n = len(s); depth = 0
    while i < n:
        c = s[i]
        if c in '"\'':
            i = scan_string(s, i); continue
        if c == '`':
            i = scan_template(s, i); continue
        if c == '/' and i + 1 < n and s[i+1] == '/':
            j = s.find('\n', i); i = n if j < 0 else j; continue
        if c == '/' and i + 1 < n and s[i+1] == '*':
            j = s.find('*/', i); i = j + 2; continue
        if c in '[{(':
            depth += 1
        elif c in ']})':
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError('no matching bracket')

lit_end = find_matching(text, lit_start)
old_literal = text[lit_start:lit_end]
print('region bytes:', len(old_literal), 'lines:', old_literal.count('\n') + 1)

# ---- tokenizer ----
def tokenize(s):
    toks = []; i = 0; n = len(s)
    num_re = re.compile(r'\d+(?:\.\d+)?(?:[eE][+-]?\d+)?')
    id_re = re.compile(r'[A-Za-z_$][A-Za-z0-9_$]*')
    while i < n:
        c = s[i]
        if c.isspace():
            i += 1; continue
        if c == '/' and i + 1 < n and s[i+1] == '/':
            j = s.find('\n', i); i = n if j < 0 else j; continue
        if c == '/' and i + 1 < n and s[i+1] == '*':
            j = s.find('*/', i); i = j + 2; continue
        if c in '"\'':
            j = scan_string(s, i); toks.append(('str', s[i:j])); i = j; continue
        if c == '`':
            j = scan_template(s, i); toks.append(('tpl', s[i:j])); i = j; continue
        m = num_re.match(s, i)
        if m:
            toks.append(('num', m.group(0))); i = m.end(); continue
        m = id_re.match(s, i)
        if m:
            toks.append(('id', m.group(0))); i = m.end(); continue
        toks.append(('p', c)); i += 1
    toks.append(('eof', ''))
    return toks

# ---- parser ----
class P:
    def __init__(self, toks):
        self.t = toks; self.i = 0
    def peek(self):
        return self.t[self.i]
    def next(self):
        tok = self.t[self.i]; self.i += 1; return tok
    def expect(self, v):
        tok = self.next()
        if tok[1] != v:
            raise ValueError(f'expected {v!r} got {tok!r} at {self.i}')
        return tok
    def parse_expr(self):
        parts = [self.parse_unary()]
        while self.peek() == ('p', '+'):
            self.next(); parts.append(self.parse_unary())
        return parts[0] if len(parts) == 1 else ('expr', parts)
    def parse_unary(self):
        if self.peek() == ('p', '-'):
            self.next(); tok = self.next()
            return ('atom', '-' + tok[1])
        return self.parse_postfix()
    def parse_postfix(self):
        node = self.parse_primary()
        while True:
            if self.peek() == ('p', '('):
                self.next(); args = []
                if self.peek()[1] != ')':
                    while True:
                        args.append(self.parse_expr())
                        if self.peek()[1] == ',':
                            self.next(); continue
                        break
                self.expect(')')
                node = ('call', node, args)
            elif self.peek() == ('p', '['):
                self.next(); idx = self.parse_expr(); self.expect(']')
                node = ('index', node, idx)
            elif self.peek() == ('p', '.'):
                self.next(); name = self.next()[1]
                node = ('member', node, name)
            else:
                break
        return node
    def parse_primary(self):
        kind, val = self.peek()
        if kind in ('str', 'tpl', 'num'):
            self.next(); return ('atom', val)
        if kind == 'id':
            self.next(); return ('id', val)
        if val == '[':
            self.next(); elems = []
            if self.peek()[1] != ']':
                while True:
                    elems.append(self.parse_expr())
                    if self.peek()[1] == ',':
                        self.next()
                        if self.peek()[1] == ']':
                            break
                        continue
                    break
            self.expect(']')
            return ('arr', elems)
        if val == '{':
            self.next(); entries = []
            if self.peek()[1] != '}':
                while True:
                    kkind, kval = self.next()
                    if kkind not in ('id', 'str', 'num'):
                        raise ValueError(f'bad key {kval!r}')
                    self.expect(':')
                    entries.append((kval, self.parse_expr()))
                    if self.peek()[1] == ',':
                        self.next()
                        if self.peek()[1] == '}':
                            break
                        continue
                    break
            self.expect('}')
            return ('obj', entries)
        if val == '(':
            self.next(); inner = self.parse_expr(); self.expect(')')
            return ('paren', inner)
        raise ValueError(f'unexpected token {kind} {val!r} at {self.i}')

toks = tokenize(old_literal)
parser = P(toks)
tree = parser.parse_expr()
if parser.peek()[0] != 'eof':
    raise ValueError(f'trailing tokens: {parser.peek()!r}')

# ---- printer ----
def inline(node):
    t = node[0]
    if t in ('atom', 'id'):
        return node[1]
    if t == 'expr':
        ps = [inline(x) for x in node[1]]
        return None if any(x is None for x in ps) else ' + '.join(ps)
    if t == 'call':
        b = inline(node[1]); aa = [inline(a) for a in node[2]]
        if b is None or any(a is None for a in aa):
            return None
        s = b + '(' + ', '.join(aa) + ')'
        return s if len(s) <= 100 else None
    if t == 'arr':
        aa = [inline(a) for a in node[1]]
        if any(a is None for a in aa):
            return None
        s = '[' + ', '.join(aa) + ']'
        return s if len(s) <= 100 else None
    if t == 'obj':
        ps = []
        for k, v in node[1]:
            iv = inline(v)
            if iv is None:
                return None
            ps.append(k + ': ' + iv)
        s = '{' + ', '.join(ps) + '}'
        return s if len(s) <= 100 else None
    if t == 'index':
        b = inline(node[1]); ix = inline(node[2])
        return None if (b is None or ix is None) else b + '[' + ix + ']'
    if t == 'member':
        b = inline(node[1])
        return None if b is None else b + '.' + node[2]
    if t == 'paren':
        iv = inline(node[1])
        return None if iv is None else '(' + iv + ')'
    return None

def fmt(node, ind):
    pad = '  ' * (ind + 1)
    s = inline(node)
    if s is not None:
        if node[0] == 'expr' and len(s) <= 500:
            return s
        if node[0] != 'expr':
            return s
    t = node[0]
    if t in ('atom', 'id'):
        return node[1]
    if t == 'expr':
        ps = [inline(x) for x in node[1]]
        if all(x is not None for x in ps):
            return ' + '.join(ps)
        return (' +\n' + '  ' * ind + ' ').join(fmt(x, ind) for x in node[1])
    if t == 'arr':
        if not node[1]:
            return '[]'
        body = ',\n'.join(pad + fmt(e, ind + 1) for e in node[1])
        return '[\n' + body + '\n' + '  ' * ind + ']'
    if t == 'obj':
        if not node[1]:
            return '{}'
        body = ',\n'.join(pad + k + ': ' + fmt(v, ind + 1) for k, v in node[1])
        return '{\n' + body + '\n' + '  ' * ind + '}'
    if t == 'call':
        b = inline(node[1])
        if b is None:
            b = fmt(node[1], ind)
        if not node[2]:
            return b + '()'
        body = ',\n'.join(pad + fmt(a, ind + 1) for a in node[2])
        return b + '(\n' + body + '\n' + '  ' * ind + ')'
    if t == 'index':
        return fmt(node[1], ind) + '[' + fmt(node[2], ind) + ']'
    if t == 'member':
        return fmt(node[1], ind) + '.' + node[2]
    if t == 'paren':
        return '(' + fmt(node[1], ind) + ')'
    raise ValueError('bad node ' + t)

new_literal = fmt(tree, 0)
new_text = text[:lit_start] + new_literal + text[lit_end:]
open(OUT, 'w', encoding='utf-8', newline='').write(new_text)
print('new region bytes:', len(new_literal), 'lines:', new_literal.count('\n') + 1)
print('total old/new bytes:', len(text), len(new_text))

# ---- validation harness ----
hstart = text.index('const P=')
hend = text.index('/* ---------- svg helpers')
helpers = text[hstart:hend]
harness = helpers + '\nconst OLD_PARTS = ' + old_literal + ';\nconst NEW_PARTS = ' + new_literal + ';\n'
harness += 'const a=JSON.stringify(OLD_PARTS),b=JSON.stringify(NEW_PARTS);\n'
harness += 'if(a===b){console.log("EQUAL len="+a.length);}else{let i=0;while(a[i]===b[i])i++;console.log("DIFFER at "+i);console.log("OLD: "+a.slice(Math.max(0,i-60),i+120));console.log("NEW: "+b.slice(Math.max(0,i-60),i+120));}\n'
import tempfile, os
open(os.path.join(tempfile.gettempdir(), 'opencode', 'validate_parts.js'), 'w', encoding='utf-8', newline='').write(harness)
print('harness written')
