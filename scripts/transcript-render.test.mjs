import assert from 'node:assert/strict';
import test from 'node:test';
import { codeBlock, createEventStore, decodeEntities, diffStats, eventTree, fmtCount, fmtDuration, looksLikeDiff, markdownTree, safeHref, serialize, textOf } from './assets/transcript-render.mjs';

const html = (text) => markdownTree(text).map(serialize).join('');
const text = (value) => markdownTree(value).map(textOf).join('|');

test('text is never markup: tags, scripts and attributes stay literal text', () => {
  const out = html('see <script>alert(1)</script> and <img src=x onerror=alert(1)> **ok**');
  assert.doesNotMatch(out, /<script|<img/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  // A paragraph that opens with a tag is a Markdown HTML block: shown whole, as text.
  assert.match(html('<script>alert(1)</script> and **x**'), /^<pre class="md-literal">&lt;script&gt;/);
  assert.match(out, /<strong>ok<\/strong>/);
  assert.match(html('<div onclick="x()">raw</div>'), /<pre class="md-literal">&lt;div onclick=/);
});

test('links: only web and mail links are links; javascript, data and relative stay text', () => {
  assert.match(html('[a](https://example.com/x?y=1)'), /<a href="https:\/\/example.com\/x\?y=1" target="_blank" rel="noopener noreferrer nofollow">a<\/a>/);
  assert.doesNotMatch(html('[a](javascript:alert(1)) [b](data:text/html,x) [c](/etc/passwd) [d](file:///x)'), /<a /);
  assert.equal(safeHref('JaVaScRiPt:alert(1)'), null);
  assert.equal(safeHref('mailto:a@b.co'), 'mailto:a@b.co');
});

test('images are never loaded; the alt text is shown', () => {
  const out = html('![diagram of **x**](https://evil.example/p.png)');
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /\[image: /);
});

test('character references decode in text but not in code', () => {
  assert.equal(decodeEntities('a &amp; b &lt;c&gt; &#65;&#x42; &unknown; &#0;'), 'a & b <c> AB &unknown; &#0;');
  assert.equal(text('Tom &amp; Jerry'), 'Tom & Jerry');
  assert.equal(text('`a &lt; b`'), 'a &lt; b');
  assert.match(html('```\n&amp; <b>\n```'), /&amp;amp; &lt;b&gt;/);
});

test('headings, lists, task lists, nesting, ordered start, quotes and rules', () => {
  const out = html('# T\n\n- a\n  - nested\n- [x] done\n- [ ] todo\n\n3. three\n4. four\n\n> quote\n\n---');
  assert.match(out, /<h3 class="md-h">T<\/h3>/);
  assert.match(out, /<li>a<ul><li>nested<\/li><\/ul><\/li>/);
  assert.match(out, /<input type="checkbox" disabled checked aria-label="done">/);
  assert.match(out, /<input type="checkbox" disabled aria-label="not done">/);
  assert.match(out, /<ol start="3"><li>three<\/li><li>four<\/li><\/ol>/);
  assert.match(out, /<blockquote><p>quote<\/p><\/blockquote><hr>/);
});

test('tables keep their header, alignment and inline formatting', () => {
  const out = html('| a | b |\n|---|:-:|\n| `x` | **y** |');
  assert.match(out, /<th scope="col">a<\/th><th scope="col" class="al-center">b<\/th>/);
  assert.match(out, /<td><code class="md-code">x<\/code><\/td><td class="al-center"><strong>y<\/strong><\/td>/);
});

test('code fences keep every character, the language and a copy button', () => {
  const out = html('```ts\nconst a = "<b>" && 1 < 2;\n\tindented\n```');
  assert.match(out, /<span class="lang">ts<\/span><button type="button" class="copy" data-copy="1">Copy<\/button>/);
  assert.ok(out.includes('const a = &quot;&lt;b&gt;&quot; &amp;&amp; 1 &lt; 2;\n\tindented'));
  assert.equal(textOf(codeBlock('x', '')), 'textCopyx');
  // An unterminated fence (a streamed message cut off) still renders as code.
  assert.match(html('```py\nprint(1)'), /<code>print\(1\)<\/code>/);
});

test('diffs are coloured per line and counted', () => {
  const patch = '--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n ctx\n-old\n+new';
  assert.equal(looksLikeDiff(patch), true);
  assert.equal(looksLikeDiff('- just a list\n- of items'), false);
  assert.deepEqual(diffStats(patch), { added: 1, removed: 1 });
  const out = html('```diff\n' + patch + '\n```');
  for (const cls of ['meta', 'hunk', 'ctx', 'del', 'add']) assert.match(out, new RegExp(`class="dl ${cls}"`));
  assert.match(html('```\n' + patch + '\n```'), /<pre class="diff"/);
});

test('hard breaks, emphasis inside words, strikethrough and escapes', () => {
  assert.match(html('line one  \nline two'), /line one<br>line two/);
  assert.match(html('snake_case_name and 2*3*4'), /snake_case_name/);
  assert.match(html('~~gone~~ \\*literal\\*'), /<del>gone<\/del> \*literal\*/);
});

test('empty and odd input never throws', () => {
  assert.deepEqual(markdownTree(''), []);
  assert.deepEqual(markdownTree(null), []);
  assert.doesNotThrow(() => markdownTree('\u0000‮ [[[ ](( ``` ~~~ | | |'));
  assert.doesNotThrow(() => markdownTree('a'.repeat(20000)));
});

test('events: a tool with a diff folds open, a plain row does not, errors are marked', () => {
  const withDiff = eventTree({ kind: 'tool', id: 't', family: 'edit', title: 'Edit', input: 'a.js', status: 'ok', durationMs: 1500, diffs: [{ path: 'a.js', patch: '-a\n+b\n+c' }] });
  const out = serialize(withDiff);
  assert.match(out, /^<details class="ev tool fam-edit st-ok"/);
  assert.match(out, /\+2<\/span><span class="minus">−1/);
  assert.match(out, /1\.5 s/);
  const plain = serialize(eventTree({ kind: 'tool', id: 'u', family: 'read', title: 'Read', input: 'x', status: 'running' }));
  assert.match(plain, /^<div class="ev tool plain fam-read st-running"/);
  const failed = serialize(eventTree({ kind: 'tool', id: 'v', family: 'shell', title: 'Run command', input: 'false', status: 'error', output: 'boom', exitCode: 2 }));
  assert.match(failed, /tool-out err/);
  assert.match(failed, /exit code 2/);
});

test('events: user, brief, assistant, hidden and shown thinking, notes, errors, status', () => {
  assert.match(serialize(eventTree({ kind: 'user', text: 'hi' })), /<div class="who">You<\/div>/);
  assert.match(serialize(eventTree({ kind: 'user', text: 'do it', brief: true })), /user brief/);
  assert.match(serialize(eventTree({ kind: 'assistant', text: 'x', phase: 'commentary' })), /commentary/);
  assert.match(textOf(eventTree({ kind: 'thinking', hidden: true, durationMs: 2000 })), /Thought · 2\.0 s \(the app does not share/);
  assert.match(serialize(eventTree({ kind: 'thinking', text: 'plan' })), /^<details class="ev thinking"/);
  assert.match(serialize(eventTree({ kind: 'note', text: 'n', level: 'warn' })), /note warn/);
  assert.match(serialize(eventTree({ kind: 'error', text: 'e' })), /role="alert"/);
  assert.equal(eventTree({ kind: 'status', state: 'running' }), null);
  assert.equal(textOf(eventTree({ kind: 'status', state: 'limit' })), 'Stopped: usage limit reached');
  assert.equal(eventTree({ kind: 'usage' }), null);
  assert.equal(eventTree({ kind: 'weird' }), null);
});

test('raw app output is shown verbatim, not as markdown', () => {
  const out = serialize(eventTree({ kind: 'assistant', raw: true, text: '**not bold**\n<b>x</b>' }));
  assert.match(out, /<pre class="raw-out" tabindex="0">\*\*not bold\*\*\n&lt;b&gt;x&lt;\/b&gt;<\/pre>/);
});

test('store: a tool re-emitted with the same id updates in place; usage and limits are kept apart', () => {
  const store = createEventStore();
  assert.equal(store.add([{ kind: 'user', text: 'a' }, { kind: 'tool', id: '1', status: 'running' }, { kind: 'assistant', text: 'b' }]), true);
  assert.equal(store.add([{ kind: 'tool', id: '1', status: 'ok' }, { kind: 'usage', outputTokens: 5 }, { kind: 'limits', windows: [] }]), true);
  assert.deepEqual(store.state.items.map((e) => `${e.kind}:${e.status ?? ''}`), ['user:', 'tool:ok', 'assistant:']);
  assert.equal(store.state.usage.outputTokens, 5);
  assert.deepEqual(store.state.limits.windows, []);
  assert.equal(store.add([]), false);
  assert.equal(store.add([null, 3]), false);
});

test('formatting helpers', () => {
  assert.equal(fmtDuration(450), '450 ms');
  assert.equal(fmtDuration(65000), '1 m 5 s');
  assert.equal(fmtDuration(NaN), '');
  assert.equal(fmtCount(1234), '1.2k');
  assert.equal(fmtCount(2_500_000), '2.5M');
  assert.equal(fmtCount(12), '12');
});
