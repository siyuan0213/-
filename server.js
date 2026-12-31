'use strict';

/* ============================================================
   云盒 · 共享数据内容存储  —  零依赖 Node.js 后端
   ------------------------------------------------------------
   功能：静态站点托管 + 文件上传/下载/预览 + 文件夹管理
   存储：data/meta.json（元数据） + data/uploads/（文件本体）
   运行：node server.js   （Node.js 18+，无需 npm install）
   ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* ---------------- 基础配置 ---------------- */
const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const META_FILE = path.join(DATA_DIR, 'meta.json');
const MAX_UPLOAD = (Number(process.env.MAX_UPLOAD_MB) || 200) * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------------- 元数据 ---------------- */
let meta = { folders: [], files: [] };
try {
  if (fs.existsSync(META_FILE)) {
    meta = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
  }
} catch (e) {
  console.error('读取元数据失败，将使用空数据：', e.message);
}
if (!Array.isArray(meta.folders)) meta.folders = [];
if (!Array.isArray(meta.files)) meta.files = [];

function saveMeta() {
  const tmp = META_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2));
  fs.renameSync(tmp, META_FILE);
}

/* ---------------- MIME 类型 ---------------- */
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  avif: 'image/avif', tiff: 'image/tiff',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  m4a: 'audio/mp4', aac: 'audio/aac',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8', json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8', html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
};

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/* ---------------- 工具函数 ---------------- */
function getExt(name) {
  const i = String(name).lastIndexOf('.');
  return i > -1 ? String(name).slice(i + 1).toLowerCase() : '';
}

function guessType(name) {
  return MIME[getExt(name)] || 'application/octet-stream';
}

function cleanName(name) {
  const s = String(name == null ? '' : name)
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 200);
  return s || '未命名';
}

function uniqueNameIn(parentId, name, folders, files) {
  const lower = name.toLowerCase();
  const existsFolder = folders.some(
    (f) => (f.parentId || '') === (parentId || '') && f.name.toLowerCase() === lower
  );
  const existsFile = files.some(
    (f) => (f.folderId || '') === (parentId || '') && f.name.toLowerCase() === lower
  );
  return existsFolder || existsFile;
}

function collectFolderIds(rootId) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of meta.folders) {
      if (!ids.has(f.id) && ids.has(f.parentId)) {
        ids.add(f.id);
        changed = true;
      }
    }
  }
  return ids;
}

function asciiFallback(name) {
  return String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
}

/* ---------------- 响应辅助 ---------------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...CORS,
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > limit) {
        aborted = true;
        reject(Object.assign(new Error('文件过大，超出限制'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks));
    });
    req.on('error', (e) => reject(e));
  });
}

async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

/* ---------------- multipart 解析 ---------------- */
function parseHeaders(text) {
  const headers = {};
  for (const line of text.split('\r\n')) {
    const i = line.indexOf(':');
    if (i > -1) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return headers;
}

function getFilename(headers) {
  const cd = headers['content-disposition'] || '';
  let m = cd.match(/filename\*=(?:UTF-8'')?([^;]+)/i);
  if (m) {
    try {
      return decodeURIComponent(m[1].trim().replace(/^"|"$/g, ''));
    } catch (e) { /* 继续尝试普通 filename */ }
  }
  m = cd.match(/filename="([^"]*)"/i) || cd.match(/filename=([^;]+)/i);
  if (m) return m[1].trim();
  return '';
}

function parseMultipart(body, boundary) {
  const sep = Buffer.from('--' + boundary);
  const parts = [];
  let start = body.indexOf(sep);
  if (start === -1) return parts;
  start += sep.length;

  while (start < body.length) {
    // 结束标记 "--"
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break;
    // 跳过边界后的 CRLF
    if (body[start] === 0x0d && body[start + 1] === 0x0a) start += 2;

    const next = body.indexOf(sep, start);
    if (next === -1) break;
    let partEnd = next;
    // 去掉内容末尾的 CRLF
    if (body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) partEnd -= 2;

    const part = body.subarray(start, partEnd);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const headersText = part.subarray(0, headerEnd).toString('utf8');
      const content = part.subarray(headerEnd + 4);
      parts.push({ headers: parseHeaders(headersText), content });
    }
    start = next + sep.length;
  }
  return parts;
}

/* ---------------- 静态文件 ---------------- */
function serveStatic(req, res, rawPathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method Not Allowed');
  }

  let pathname = rawPathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch (e) {
    return sendText(res, 400, 'Bad Request');
  }
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.resolve(PUBLIC_DIR, '.' + pathname);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendText(res, 403, 'Forbidden');
  }

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) return sendText(res, 404, '404 Not Found');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ---------------- 文件流式响应 ---------------- */
function serveFileContent(res, rec, disposition) {
  const filePath = path.join(UPLOAD_DIR, rec.storedName);
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      return sendJson(res, 404, { error: '文件已丢失' });
    }
    const encoded = encodeURIComponent(rec.name);
    res.writeHead(200, {
      'Content-Type': rec.type || guessType(rec.name),
      'Content-Length': st.size,
      'Content-Disposition':
        `${disposition}; filename="${asciiFallback(rec.name)}"; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'private, max-age=60',
      ...CORS,
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ---------------- API 处理 ---------------- */
async function handleApi(req, res, url, pathname) {
  /* --- 获取整棵目录树 --- */
  if (pathname === '/api/tree' && req.method === 'GET') {
    return sendJson(res, 200, { folders: meta.folders, files: meta.files });
  }

  /* --- 新建文件夹 --- */
  if (pathname === '/api/folders' && req.method === 'POST') {
    let body;
    try {
      body = await readJson(req);
    } catch (e) {
      return sendJson(res, 400, { error: '请求格式错误' });
    }
    const name = cleanName(body.name);
    if (!name) return sendJson(res, 400, { error: '文件夹名称不能为空' });
    const parentId = body.parentId || '';
    if (parentId && !meta.folders.some((f) => f.id === parentId)) {
      return sendJson(res, 404, { error: '父文件夹不存在' });
    }
    if (uniqueNameIn(parentId, name, meta.folders, meta.files)) {
      return sendJson(res, 409, { error: '当前目录下已存在同名文件或文件夹' });
    }
    const folder = {
      id: crypto.randomUUID(),
      name,
      parentId,
      createdAt: Date.now(),
    };
    meta.folders.push(folder);
    saveMeta();
    return sendJson(res, 201, { folder });
  }

  /* --- 文件夹重命名 / 删除 --- */
  const folderMatch = pathname.match(/^\/api\/folders\/([^/]+)$/);
  if (folderMatch) {
    const id = decodeURIComponent(folderMatch[1]);
    const folder = meta.folders.find((f) => f.id === id);
    if (!folder) return sendJson(res, 404, { error: '文件夹不存在' });

    if (req.method === 'PATCH') {
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        return sendJson(res, 400, { error: '请求格式错误' });
      }
      const name = cleanName(body.name);
      if (!name) return sendJson(res, 400, { error: '文件夹名称不能为空' });
      if (
        meta.folders.some(
          (f) => f.id !== id && (f.parentId || '') === (folder.parentId || '') && f.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        return sendJson(res, 409, { error: '当前目录下已存在同名文件夹' });
      }
      folder.name = name;
      saveMeta();
      return sendJson(res, 200, { folder });
    }

    if (req.method === 'DELETE') {
      const ids = collectFolderIds(id);
      const removedFiles = meta.files.filter((f) => ids.has(f.folderId));
      for (const f of removedFiles) {
        try {
          fs.unlinkSync(path.join(UPLOAD_DIR, f.storedName));
        } catch (e) { /* 文件可能已被手动删除 */ }
      }
      meta.files = meta.files.filter((f) => !ids.has(f.folderId));
      meta.folders = meta.folders.filter((f) => !ids.has(f.id));
      saveMeta();
      return sendJson(res, 200, { ok: true, removedFolders: ids.size, removedFiles: removedFiles.length });
    }

    return sendJson(res, 405, { error: '不支持的请求方法' });
  }

  /* --- 上传文件 --- */
  if (pathname === '/api/files' && req.method === 'POST') {
    const folderId = url.searchParams.get('folderId') || '';
    if (folderId && !meta.folders.some((f) => f.id === folderId)) {
      return sendJson(res, 404, { error: '目标文件夹不存在' });
    }
    const ct = req.headers['content-type'] || '';
    const bm = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!/multipart\/form-data/i.test(ct) || !bm) {
      return sendJson(res, 400, { error: '请求格式错误（需要 multipart/form-data）' });
    }
    const boundary = (bm[1] || bm[2]).trim();

    let body;
    try {
      body = await readBody(req, MAX_UPLOAD);
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message });
    }

    const parts = parseMultipart(body, boundary);
    const filePart = parts.find((p) => {
      const cd = p.headers['content-disposition'] || '';
      return /name="file"/i.test(cd) || /name=file\b/i.test(cd);
    });
    if (!filePart || !filePart.content || !filePart.content.length) {
      return sendJson(res, 400, { error: '没有收到文件内容' });
    }

    const originalName = cleanName(getFilename(filePart.headers));
    // 同名文件自动加序号
    let finalName = originalName;
    const ext = originalName.lastIndexOf('.') > 0 ? originalName.slice(originalName.lastIndexOf('.')) : '';
    const base = ext ? originalName.slice(0, -ext.length) : originalName;
    let n = 1;
    while (uniqueNameIn(folderId, finalName, meta.folders, meta.files)) {
      finalName = `${base}(${n})${ext}`;
      n++;
    }

    const id = crypto.randomUUID();
    const storedName = id;
    fs.writeFileSync(path.join(UPLOAD_DIR, storedName), filePart.content);

    const rec = {
      id,
      name: finalName,
      size: filePart.content.length,
      type: filePart.headers['content-type'] || guessType(finalName),
      folderId,
      createdAt: Date.now(),
      storedName,
    };
    meta.files.push(rec);
    saveMeta();
    return sendJson(res, 201, { file: rec });
  }

  /* --- 文件原始内容 / 下载 --- */
  const fileContentMatch = pathname.match(/^\/api\/files\/([^/]+)\/(raw|download)$/);
  if (fileContentMatch && req.method === 'GET') {
    const id = decodeURIComponent(fileContentMatch[1]);
    const rec = meta.files.find((f) => f.id === id);
    if (!rec) return sendJson(res, 404, { error: '文件不存在' });
    return serveFileContent(res, rec, fileContentMatch[2] === 'download' ? 'attachment' : 'inline');
  }

  /* --- 文件重命名 / 移动 / 删除 --- */
  const fileMatch = pathname.match(/^\/api\/files\/([^/]+)$/);
  if (fileMatch) {
    const id = decodeURIComponent(fileMatch[1]);
    const rec = meta.files.find((f) => f.id === id);
    if (!rec) return sendJson(res, 404, { error: '文件不存在' });

    if (req.method === 'PATCH') {
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        return sendJson(res, 400, { error: '请求格式错误' });
      }
      if (body.name != null) {
        const name = cleanName(body.name);
        if (!name) return sendJson(res, 400, { error: '文件名不能为空' });
        if (
          meta.files.some(
            (f) => f.id !== id && (f.folderId || '') === (rec.folderId || '') && f.name.toLowerCase() === name.toLowerCase()
          )
        ) {
          return sendJson(res, 409, { error: '当前目录下已存在同名文件' });
        }
        rec.name = name;
      }
      if (body.folderId != null) {
        const target = body.folderId || '';
        if (target && !meta.folders.some((f) => f.id === target)) {
          return sendJson(res, 404, { error: '目标文件夹不存在' });
        }
        rec.folderId = target;
      }
      saveMeta();
      return sendJson(res, 200, { file: rec });
    }

    if (req.method === 'DELETE') {
      try {
        fs.unlinkSync(path.join(UPLOAD_DIR, rec.storedName));
      } catch (e) { /* 忽略 */ }
      meta.files = meta.files.filter((f) => f.id !== id);
      saveMeta();
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 405, { error: '不支持的请求方法' });
  }

  return sendJson(res, 404, { error: '接口不存在' });
}

/* ---------------- HTTP 服务 ---------------- */
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      return res.end();
    }
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, url, pathname);
    }
    return serveStatic(req, res, pathname);
  } catch (e) {
    console.error('请求处理出错:', e);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
    else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`云盒共享站已启动：http://localhost:${PORT}`);
  console.log(`数据目录：${DATA_DIR}`);
});
