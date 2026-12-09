/**
 * Local test for the admin panel's raw read path.
 *
 * The admin page reads posts.json from the GitHub Contents API. GitHub returns
 * an empty `content` field once the file passes 1MB, which used to break the
 * panel. This script mocks the API with both shapes (raw text and base64 JSON)
 * and checks that the parsing logic in the panel handles each one.
 */
const http = require('http');

/** The exact parsing logic copied from public/admin/index.html. */
function decodeB64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function parsePostsResponse(text) {
  const trimmed = text.trimStart();
  if (!trimmed) throw new Error('文章数据为空');

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error('文章数据不是合法 JSON：' + e.message);
  }

  if (parsed && typeof parsed === 'object' && 'content' in parsed) {
    if (!parsed.content) throw new Error('文章数据为空：GitHub 未返回 content 字段');
    return JSON.parse(decodeB64(parsed.content)).posts;
  }
  return parsed.posts;
}

const payload = {
  posts: [
    { slug: 'a', title: '甲', status: 'public' },
    { slug: 'b', title: '乙', status: 'draft' },
  ],
};
const jsonText = JSON.stringify(payload, null, 2);

const cases = [
  {
    name: 'raw 模式（大文件场景，GitHub 返回纯文本）',
    body: jsonText,
    contentType: 'application/vnd.github.raw',
    expect: 2,
  },
  {
    name: 'JSON 模式（普通情况，content 带 base64）',
    body: JSON.stringify({
      content: Buffer.from(jsonText, 'utf-8').toString('base64'),
      encoding: 'base64',
    }),
    contentType: 'application/vnd.github+json',
    expect: 2,
  },
  {
    name: 'JSON 模式但 content 为空（旧版行为，会崩）',
    body: JSON.stringify({ content: '', encoding: 'none' }),
    contentType: 'application/vnd.github+json',
    expect: null, // should throw
  },
  {
    name: 'raw 模式但文件为空',
    body: '',
    contentType: 'application/vnd.github.raw',
    expect: null, // should throw
  },
];

let failures = 0;

const server = http.createServer((req, res) => {
  const c = cases[server.current];
  res.writeHead(200, { 'Content-Type': c.contentType });
  res.end(c.body);
});

server.listen(4399, '127.0.0.1', async () => {
  for (let i = 0; i < cases.length; i++) {
    server.current = i;
    const c = cases[i];
    let result;
    let error = null;
    try {
      const r = await fetch(`http://127.0.0.1:4399/x?t=${Date.now()}`, {
        headers: { Accept: 'application/vnd.github.raw' },
      });
      const text = await r.text();
      result = parsePostsResponse(text);
    } catch (e) {
      error = e.message;
    }

    const ok = c.expect === null ? error !== null : result && result.length === c.expect;
    if (!ok) failures++;
    console.log(`${ok ? '✓' : '✗'} ${c.name}`);
    if (error) console.log(`    抛错: ${error}`);
    else console.log(`    解析到 ${result.length} 篇文章: ${result.map((p) => p.slug).join(', ')}`);
  }
  server.close();
  console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`);
  process.exit(failures === 0 ? 0 : 1);
});
